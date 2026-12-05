import { Controller, GET, POST } from "fastify-decorators";
import type { FastifyBaseLogger, FastifyReply, FastifyRequest } from "fastify";
import bcrypt from "bcryptjs";
import { createUser, hasAnyUser, findUserByEmail, findUserById, findOrCreateOAuthUser } from "../db/users.repository";
import { BCRYPT_ROUNDS, OAUTH_FETCH_TIMEOUT_MS } from "../constants";
import { issueSessionToken, issuePendingTwoFactorToken } from "../services/auth-tokens";
import { isLocked, recordFail, blockKey, clearFails, tokenKey, userKey, userLocked, recordUserFail, verifyTotpOrRecoveryCode } from "../services/totp-guard";
import { sendSigninAlert } from "../services/email";
import { registrationEnabled } from "../services/instance";
import { hasPendingInvite } from "../db/org-members.repository";

const REGISTRATION_CLOSED = "Sign-ups are closed on this instance - ask the owner for an invite";

/**
 * Closed instances still let invited people create their account, and the very first
 * account (the owner of a fresh install) can always be created.
 */
async function mayRegister(email: string): Promise<boolean> {
  if (registrationEnabled) return true;
  if (!(await hasAnyUser())) return true;
  return hasPendingInvite(email);
}

declare module "@fastify/jwt" {
  interface FastifyJWT {
    user: { userId: string; email: string; pending2fa?: boolean; apiKeyEnv?: string; sid?: string; svc?: boolean };
  }
}

const AUTH_RATE_LIMIT = {
  max: parseInt(process.env["AUTH_RATE_LIMIT_MAX"] ?? "10", 10),
  timeWindow: "1 minute",
};

const DUMMY_PASSWORD_HASH = bcrypt.hashSync("llm-lens-dummy-password", BCRYPT_ROUNDS);

@Controller("/auth")
export class AuthController {
  @GET("/config")
  async config() {
    return { registrationEnabled };
  }

  @POST("/register", { config: { rateLimit: AUTH_RATE_LIMIT } })
  async register(
    request: FastifyRequest<{ Body: { email: string; password: string } }>,
    reply: FastifyReply
  ) {
    const { password } = request.body;
    const email = typeof request.body.email === "string" ? request.body.email.trim().toLowerCase() : "";

    if (!email || typeof password !== "string" || !password) {
      return reply.status(400).send({ error: "Email and password are required" });
    }
    if (password.length < 8) {
      return reply.status(400).send({ error: "Password must be at least 8 characters" });
    }

    if (!(await mayRegister(email))) {
      return reply.status(403).send({ error: REGISTRATION_CLOSED });
    }

    const existing = await findUserByEmail(email);
    if (existing) {
      return reply.status(409).send({ error: "Email already in use" });
    }

    const passwordHash = await bcrypt.hash(password, BCRYPT_ROUNDS);
    const user = await createUser(email, passwordHash);

    const token = await issueSessionToken(request, user);
    return reply.status(201).send({ token, user });
  }

  @POST("/login", { config: { rateLimit: AUTH_RATE_LIMIT } })
  async login(
    request: FastifyRequest<{ Body: { email: string; password: string } }>,
    reply: FastifyReply
  ) {
    const { password } = request.body;
    const email = typeof request.body.email === "string" ? request.body.email.trim().toLowerCase() : "";

    if (!email || typeof password !== "string" || !password) {
      return reply.status(400).send({ error: "Email and password are required" });
    }

    const user = await findUserByEmail(email);
    if (!user) {
      // spend comparable time as for a real user so response timing doesn't reveal which e-mails exist
      await bcrypt.compare(password, DUMMY_PASSWORD_HASH);
      return reply.status(401).send({ error: "Invalid email or password" });
    }

    const valid = await bcrypt.compare(password, user.passwordHash);
    if (!valid) {
      return reply.status(401).send({ error: "Invalid email or password" });
    }

    if (user.totpEnabled) {
      const pendingToken = issuePendingTwoFactorToken(request.server, user);
      return { requiresTwoFactor: true, pendingToken };
    }

    const token = await issueSessionToken(request, user);
    const prefs: Record<string, unknown> = JSON.parse(user.preferences);
    if (prefs["signinAlerts"] !== false) {
      void sendSigninAlert(user.email, request.ip, request.headers["user-agent"] ?? "unknown")
        .catch((err: unknown) => request.server.log.warn({ err }, "Failed to send signin alert"));
    }
    return { token, user: { id: user.id, email: user.email } };
  }

  @POST("/login/2fa", { config: { rateLimit: AUTH_RATE_LIMIT } })
  async loginTwoFactor(
    request: FastifyRequest<{ Body: { pendingToken: string; code: string } }>,
    reply: FastifyReply
  ) {
    const { pendingToken, code } = request.body;
    if (typeof pendingToken !== "string" || typeof code !== "string" || !pendingToken || !code) {
      return reply.status(400).send({ error: "pendingToken and code are required" });
    }

    let payload: { userId: string; email: string; pending2fa?: boolean };
    try {
      payload = request.server.jwt.verify(pendingToken);
    } catch {
      return reply.status(401).send({ error: "Invalid or expired pending token" });
    }
    if (!payload.pending2fa) {
      return reply.status(401).send({ error: "Invalid pending token" });
    }

    const user = await findUserById(payload.userId);
    if (!user || !user.totpEnabled || !user.totpSecret) {
      return reply.status(401).send({ error: "Two-factor authentication is not enabled" });
    }

    const tKey = tokenKey(pendingToken);
    if (isLocked(tKey) || userLocked(user.id)) {
      return reply.status(429).send({ error: "Too many failed attempts - sign in again" });
    }
    const valid = await verifyTotpOrRecoveryCode(user, code);
    if (!valid) {
      recordFail(tKey);
      recordUserFail(user.id);
      return reply.status(401).send({ error: "Invalid code" });
    }
    clearFails(userKey(user.id));
    // a pending token is single-use: block it so it can't be replayed
    blockKey(tKey);

    const token = await issueSessionToken(request, user);
    return { token, user: { id: user.id, email: user.email } };
  }

  // ── OAuth callbacks ─────────────────────────────────────────────────────────
  // These live here rather than in index.ts because they contain auth business
  // logic (user creation, JWT signing) — not just routing configuration.

  @GET("/google/callback")
  async googleCallback(request: FastifyRequest, reply: FastifyReply) {
    const frontendUrl = process.env["FRONTEND_URL"] ?? "http://localhost:3000";
    const tokenSet = await request.server.googleOAuth2.getAccessTokenFromAuthorizationCodeFlow(request, reply);

    const profile = await fetchWithTimeout<{ id: string; email: string; verified_email?: boolean; email_verified?: boolean }>(
      request.log,
      "https://www.googleapis.com/userinfo/v2/me",
      { headers: { Authorization: `Bearer ${tokenSet.token.access_token}` } },
    );
    if (!profile?.email || !(profile.verified_email === true || profile.email_verified === true)) {
      return reply.redirect(`${frontendUrl}/login?error=no_email`);
    }

    if (!(await findUserByEmail(profile.email)) && !(await mayRegister(profile.email))) {
      return reply.redirect(`${frontendUrl}/login?error=registration_closed`);
    }
    return finishOAuth(request, reply, frontendUrl, profile.email, "google", String(profile.id));
  }

  @GET("/github/callback")
  async githubCallback(request: FastifyRequest, reply: FastifyReply) {
    const frontendUrl = process.env["FRONTEND_URL"] ?? "http://localhost:3000";
    const tokenSet = await request.server.githubOAuth2.getAccessTokenFromAuthorizationCodeFlow(request, reply);

    const ghHeaders = {
      Authorization: `Bearer ${tokenSet.token.access_token}`,
      Accept: "application/json",
      "User-Agent": "llm-lens",
    };

    const profile = await fetchWithTimeout<{ id: number; email: string | null }>(
      request.log,
      "https://api.github.com/user",
      { headers: ghHeaders },
    );

    // the public profile email is not guaranteed to be verified - use only the primary verified one
    const emails = await fetchWithTimeout<Array<{ email: string; primary: boolean; verified: boolean }>>(
      request.log,
      "https://api.github.com/user/emails",
      { headers: ghHeaders },
    );
    const email = emails?.find((e) => e.primary && e.verified)?.email ?? null;

    if (!email) return reply.redirect(`${frontendUrl}/login?error=no_email`);

    if (!(await findUserByEmail(email)) && !(await mayRegister(email))) {
      return reply.redirect(`${frontendUrl}/login?error=registration_closed`);
    }
    return finishOAuth(request, reply, frontendUrl, email, "github", String(profile?.id));
  }
}

async function finishOAuth(
  request: FastifyRequest,
  reply: FastifyReply,
  frontendUrl: string,
  email: string,
  provider: string,
  providerId: string,
) {
  const result = await findOrCreateOAuthUser(email, provider, providerId);
  if (!result.ok) return reply.redirect(`${frontendUrl}/login?error=oauth_email_exists`);
  const user = result.user;
  if (user.totpEnabled) {
    const pendingToken = issuePendingTwoFactorToken(request.server, user);
    return reply.redirect(`${frontendUrl}/auth/callback?pending=${encodeURIComponent(pendingToken)}`);
  }
  const token = await issueSessionToken(request, { id: user.id, email: user.email });
  return reply.redirect(`${frontendUrl}/auth/callback?token=${token}`);
}

// Fetch with a hard timeout so OAuth provider slowness doesn't hang the server.
// A failed call yields null (the caller redirects with an error) and is logged.
async function fetchWithTimeout<T>(log: FastifyBaseLogger, url: string, init?: RequestInit): Promise<T | null> {
  try {
    const res = await fetch(url, { ...init, signal: AbortSignal.timeout(OAUTH_FETCH_TIMEOUT_MS) });
    if (!res.ok) {
      log.warn({ url, status: res.status }, "OAuth provider request failed");
      return null;
    }
    return (await res.json()) as T;
  } catch (err) {
    log.warn({ err, url }, "OAuth provider request failed");
    return null;
  }
}
