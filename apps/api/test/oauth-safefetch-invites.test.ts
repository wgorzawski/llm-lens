// OAuth sign-in, safe-fetch URL validation and the invite flow (#120).
// The app is built against one in-memory SQLite database; the OAuth token
// exchange and the provider profile request are stubbed, so the real
// handler logic (user creation, redirect shape, rejections) is exercised.
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.hoisted(() => {
  process.env["DATABASE_URL"] = ":memory:";
  process.env["JWT_SECRET"] = "test-secret";
});

import { createApp } from "../src/app";
import { initDb, db } from "../src/db/index";
import { users, orgs } from "../src/db/schema";
import { assertSafeUrl, isPrivateAddress } from "../src/services/safe-fetch";
import type { FastifyInstance } from "fastify";

const OWNER_ID = "550e8400-e29b-41d4-a716-446655440010";
const INVITEE_ID = "550e8400-e29b-41d4-a716-446655440011";
const ORG_SLUG = "test-org";

let app: FastifyInstance;
let ownerToken: string;
let inviteeToken: string;

const stubGoogleProfile = (profile: unknown) => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(JSON.stringify(profile), { status: 200 })),
  );
};

beforeAll(async () => {
  await initDb();
  app = await createApp({ logger: false, jwtSecret: "test-secret" });

  await db.insert(users).values({ id: OWNER_ID, email: "owner@example.com", org: ORG_SLUG });
  await db.insert(users).values({ id: INVITEE_ID, email: "invitee@example.com", org: "personal" });
  await db.insert(orgs).values({ slug: ORG_SLUG, name: "Test Org" });
  // svc tokens skip the session check, like the server's own seeding requests
  ownerToken = app.jwt.sign({ userId: OWNER_ID, email: "owner@example.com", svc: true }, { expiresIn: "15m" });
  inviteeToken = app.jwt.sign({ userId: INVITEE_ID, email: "invitee@example.com", svc: true }, { expiresIn: "15m" });
});

afterAll(async () => {
  await app.close();
  vi.unstubAllGlobals();
});

describe("safe-fetch URL validation", () => {
  it("allows plain public http(s) URLs", async () => {
    // IP literals keep these free of DNS lookups
    for (const url of ["http://93.184.216.34/hook", "https://[2001:db8::1]/hook", "https://[2606:2800:220:1:248:1893:25c8:1946]/hook"]) {
      await expect(assertSafeUrl(url)).resolves.toBeInstanceOf(URL);
    }
  });

  it("rejects non-http schemes and embedded credentials", async () => {
    await expect(assertSafeUrl("ftp://hooks.example.com")).rejects.toThrow("http or https");
    await expect(assertSafeUrl("https://user:pass@hooks.example.com")).rejects.toThrow("credentials");
    await expect(assertSafeUrl("not a url")).rejects.toThrow("Invalid URL");
  });

  it("rejects loopback, private and link-local targets", async () => {
    for (const url of [
      "https://localhost/hook",
      "http://127.0.0.1:8080/hook",
      "http://10.1.2.3/hook",
      "http://169.254.169.254/latest/meta-data", // cloud metadata
      "http://192.168.0.10/hook",
      "http://172.16.5.5/hook",
      "http://[::1]/hook",
      "http://[fc00::1]/hook",
      "http://[fe80::1]/hook",
      "http://[::ffff:10.0.0.1]/hook",
    ]) {
      await expect(assertSafeUrl(url), url).rejects.toThrow("private");
    }
  });

  it("classifies addresses without a DNS lookup", () => {
    for (const ip of ["0.0.0.1", "100.64.0.1", "192.0.0.1", "224.0.0.1", "255.255.255.255"]) {
      expect(isPrivateAddress(ip), ip).toBe(true);
    }
    expect(isPrivateAddress("93.184.216.34")).toBe(false);
    expect(isPrivateAddress("2606:2800:220:1:248:1893:25c8:1946")).toBe(false);
  });

  it("lets a self-hoster allow private webhooks explicitly", async () => {
    vi.stubEnv("ALLOW_PRIVATE_WEBHOOKS", "true");
    await expect(assertSafeUrl("http://127.0.0.1:9000/hook")).resolves.toBeInstanceOf(URL);
    vi.unstubAllEnvs();
  });
});

describe("OAuth sign-in", () => {
  it("creates the user and redirects with a session token", async () => {
    // The token exchange is stubbed at the plugin seam; the profile request
    // runs through the real fetchWithTimeout path with a stubbed fetch.
    app.googleOAuth2.getAccessTokenFromAuthorizationCodeFlow = (async () => ({
      token: { access_token: "stubbed" },
    })) as never;
    stubGoogleProfile({ id: "google-1", email: "newperson@example.com", verified_email: true });

    const res = await app.inject({ method: "GET", url: "/api/auth/google/callback?code=abc" });
    expect(res.statusCode).toBe(302);
    expect(res.headers.location).toMatch(/^http:\/\/localhost:3000\/auth\/callback\?token=/);
    const token = new URL(res.headers.location as string).searchParams.get("token") as string;
    const payload = app.jwt.verify<{ userId: string; email: string }>(token);
    expect(payload.email).toBe("newperson@example.com");
    vi.unstubAllGlobals();
  });

  it("rejects a provider profile without a verified email", async () => {
    app.googleOAuth2.getAccessTokenFromAuthorizationCodeFlow = (async () => ({
      token: { access_token: "stubbed" },
    })) as never;
    stubGoogleProfile({ id: "google-2", email: "unverified@example.com", verified_email: false });

    const res = await app.inject({ method: "GET", url: "/api/auth/google/callback?code=abc" });
    expect(res.statusCode).toBe(302);
    expect(res.headers.location).toBe("http://localhost:3000/login?error=no_email");
    vi.unstubAllGlobals();
  });

  it("rejects sign-in when the email belongs to a different provider", async () => {
    app.googleOAuth2.getAccessTokenFromAuthorizationCodeFlow = (async () => ({
      token: { access_token: "stubbed" },
    })) as never;
    stubGoogleProfile({ id: "google-3", email: "owner@example.com", verified_email: true });

    const res = await app.inject({ method: "GET", url: "/api/auth/google/callback?code=abc" });
    expect(res.statusCode).toBe(302);
    expect(res.headers.location).toBe("http://localhost:3000/login?error=oauth_email_exists");
    vi.unstubAllGlobals();
  });
});

describe("invite flow", () => {
  it("creates an invite, previews it without auth, and rejects duplicates", async () => {
    const create = await app.inject({
      method: "POST",
      url: "/api/orgs/me/members/invite",
      headers: { authorization: `Bearer ${ownerToken}` },
      payload: { email: "newmember@example.com", role: "member" },
    });
    expect(create.statusCode).toBe(201);
    const { id, token, inviteUrl } = create.json();
    expect(inviteUrl).toContain(`/invite/${token}`);

    const preview = await app.inject({ method: "GET", url: `/api/orgs/invites/${token}` });
    expect(preview.statusCode).toBe(200);
    expect(preview.json()).toMatchObject({ email: "newmember@example.com", role: "member" });

    const duplicate = await app.inject({
      method: "POST",
      url: "/api/orgs/me/members/invite",
      headers: { authorization: `Bearer ${ownerToken}` },
      payload: { email: "newmember@example.com", role: "member" },
    });
    expect(duplicate.statusCode).toBe(409);
    expect(id).toBeTruthy();
  });

  it("rejects invalid roles and owner invites", async () => {
    for (const [payload, status] of [
      [{ email: "x@example.com", role: "supreme" }, 400],
      [{ email: "x@example.com", role: "owner" }, 400],
      [{ email: "", role: "member" }, 400],
    ] as const) {
      const res = await app.inject({
        method: "POST",
        url: "/api/orgs/me/members/invite",
        headers: { authorization: `Bearer ${ownerToken}` },
        payload,
      });
      expect(res.statusCode, JSON.stringify(payload)).toBe(status);
    }
  });

  it("only the invited email can accept, and accepting joins the org", async () => {
    const create = await app.inject({
      method: "POST",
      url: "/api/orgs/me/members/invite",
      headers: { authorization: `Bearer ${ownerToken}` },
      payload: { email: "invitee@example.com", role: "member" },
    });
    const { token } = create.json();

    const wrongUser = await app.inject({
      method: "POST",
      url: `/api/orgs/invites/${token}/accept`,
      headers: { authorization: `Bearer ${ownerToken}` },
    });
    expect(wrongUser.statusCode).toBe(403);

    const accept = await app.inject({
      method: "POST",
      url: `/api/orgs/invites/${token}/accept`,
      headers: { authorization: `Bearer ${inviteeToken}` },
    });
    expect(accept.statusCode).toBe(200);
    expect(accept.json().slug).toBe(ORG_SLUG);

    const used = await app.inject({ method: "GET", url: `/api/orgs/invites/${token}` });
    expect(used.statusCode).toBe(404);
  });

  it("an expired invite is replaced by a fresh one instead of erroring", async () => {
    const create = await app.inject({
      method: "POST",
      url: "/api/orgs/me/members/invite",
      headers: { authorization: `Bearer ${ownerToken}` },
      payload: { email: "replaceable@example.com", role: "viewer" },
    });
    expect(create.statusCode).toBe(201);

    // Age the pending invite past INVITE_TTL_MS (7 days).
    const { orgMembers } = await import("../src/db/schema");
    const { eq } = await import("drizzle-orm");
    await db
      .update(orgMembers)
      .set({ invitedAt: Date.now() - 8 * 24 * 60 * 60 * 1000 })
      .where(eq(orgMembers.email, "replaceable@example.com"));

    const renewed = await app.inject({
      method: "POST",
      url: "/api/orgs/me/members/invite",
      headers: { authorization: `Bearer ${ownerToken}` },
      payload: { email: "replaceable@example.com", role: "viewer" },
    });
    expect(renewed.statusCode).toBe(201);
  });
});
