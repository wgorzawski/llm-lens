import type { RequestContext, Route } from "../router";
import { fail, STATUS } from "../http";
import { MIN_PASSWORD_LENGTH } from "../constants";
import { hashPassword, verifyPassword } from "../lib/crypto";
import { verifyToken } from "../lib/token";
import { createUser, findUserByEmail, findUserById } from "../repo/users";
import { issuePendingTwoFactorToken, issueSessionToken } from "../services/auth-tokens";
import { blockKey, clearFails, isLocked, recordFail, recordUserFail, tokenKey, userKey, userLocked, verifyTotpOrRecoveryCode } from "../services/totp-guard";
import { bodyOf, stringField } from "./common";

// Port of apps/api/src/controllers/auth.controller.ts. Sign-ups are open (the public demo
// runs with REGISTRATION_ENABLED unset); Google/GitHub sign-in needs a server and is
// hidden in the static demo. Sign-in alert e-mails are not sent.

interface SignedIn {
  token: string;
  user: { id: string; email: string };
}

type LoginResult = SignedIn | { requiresTwoFactor: true; pendingToken: string };

const INVALID_LOGIN = "Invalid email or password";

function credentials(ctx: RequestContext): { email: string; password: string } {
  const body = bodyOf(ctx);
  const email = stringField(body, "email")?.trim().toLowerCase();
  const password = stringField(body, "password");
  if (!email || !password) return fail(STATUS.badRequest, "Email and password are required");
  return { email, password };
}

function config(): { registrationEnabled: boolean } {
  return { registrationEnabled: true };
}

async function register(ctx: RequestContext): Promise<SignedIn> {
  const { email, password } = credentials(ctx);
  if (password.length < MIN_PASSWORD_LENGTH) fail(STATUS.badRequest, "Password must be at least 8 characters");
  if (findUserByEmail(ctx.db, email)) fail(STATUS.conflict, "Email already in use");
  const user = createUser(ctx.db, email, await hashPassword(password));
  const token = issueSessionToken(ctx.db, user, ctx.userAgent);
  return { token, user: { id: user.id, email: user.email } };
}

async function login(ctx: RequestContext): Promise<LoginResult> {
  const { email, password } = credentials(ctx);
  const user = findUserByEmail(ctx.db, email);
  if (!user || !(await verifyPassword(password, user.passwordHash))) return fail(STATUS.unauthorized, INVALID_LOGIN);
  if (user.totpEnabled) return { requiresTwoFactor: true, pendingToken: issuePendingTwoFactorToken(ctx.db, user) };
  const token = issueSessionToken(ctx.db, user, ctx.userAgent);
  return { token, user: { id: user.id, email: user.email } };
}

async function loginTwoFactor(ctx: RequestContext): Promise<SignedIn> {
  const body = bodyOf(ctx);
  const pendingToken = stringField(body, "pendingToken");
  const code = stringField(body, "code");
  if (!pendingToken || !code) return fail(STATUS.badRequest, "pendingToken and code are required");

  const now = ctx.db.now();
  const payload = verifyToken(pendingToken, now);
  if (!payload) return fail(STATUS.unauthorized, "Invalid or expired pending token");
  if (!payload.pending2fa) return fail(STATUS.unauthorized, "Invalid pending token");

  const user = findUserById(ctx.db, payload.userId);
  if (!user?.totpEnabled || !user.totpSecret) return fail(STATUS.unauthorized, "Two-factor authentication is not enabled");

  const tKey = tokenKey(pendingToken);
  if (isLocked(tKey, now) || userLocked(user.id, now)) return fail(STATUS.tooManyRequests, "Too many failed attempts - sign in again");
  if (!(await verifyTotpOrRecoveryCode(ctx.db, user, code))) {
    recordFail(tKey, now);
    recordUserFail(user.id, now);
    return fail(STATUS.unauthorized, "Invalid code");
  }
  clearFails(userKey(user.id));
  blockKey(tKey, now); // a pending token is single-use

  const token = issueSessionToken(ctx.db, user, ctx.userAgent);
  return { token, user: { id: user.id, email: user.email } };
}

export const authRoutes: Route[] = [
  { method: "GET", path: "/auth/config", public: true, handler: config },
  { method: "POST", path: "/auth/register", public: true, handler: register },
  { method: "POST", path: "/auth/login", public: true, handler: login },
  { method: "POST", path: "/auth/login/2fa", public: true, handler: loginTwoFactor },
];
