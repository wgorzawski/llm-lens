// Webhook signing (#135): the X-LLM-Lens-Signature format and the org secret
// rotation routes. Runs against the in-memory harness (see api.test.ts).
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.hoisted(() => {
  process.env["DATABASE_URL"] = ":memory:";
  process.env["JWT_SECRET"] = "test-secret";
});

import { createApp } from "../src/app";
import { initDb, db } from "../src/db/index";
import { orgs, users } from "../src/db/schema";
import { eq } from "drizzle-orm";
import { signWebhook, verifyWebhookSignature } from "../src/services/notify";
import type { FastifyInstance } from "fastify";

const SECRET = "whsec_abc123";

describe("signWebhook / verifyWebhookSignature", () => {
  it("produces t=<unix>,v1=<hex hmac of '<t>.<body>'>", () => {
    const body = JSON.stringify({ event: "alert", alert: { kind: "error_rate" } });
    const header = signWebhook(body, SECRET, 1765280000);
    expect(header.startsWith("t=1765280000,v1=")).toBe(true);
    const v1 = header.split(",")[1]!.slice(3);
    expect(v1).toMatch(/^[0-9a-f]{64}$/);
  });

  it("verifies a signature made from the same body and secret", () => {
    const body = JSON.stringify({ event: "trace.created", trace: { id: "tr_1" } });
    expect(verifyWebhookSignature(signWebhook(body, SECRET, 1765280000), body, SECRET, 1765280000)).toBe(true);
  });

  it("rejects a tampered body", () => {
    const header = signWebhook(JSON.stringify({ a: 1 }), SECRET, 1765280000);
    expect(verifyWebhookSignature(header, JSON.stringify({ a: 2 }), SECRET, 1765280000)).toBe(false);
  });

  it("rejects a different secret and a malformed header", () => {
    const body = JSON.stringify({ a: 1 });
    expect(verifyWebhookSignature(signWebhook(body, SECRET, 1765280000), body, "whsec_other", 1765280000)).toBe(false);
    expect(verifyWebhookSignature("t=1765280000", body, SECRET, 1765280000)).toBe(false);
    expect(verifyWebhookSignature("garbage", body, SECRET, 1765280000)).toBe(false);
  });

  it("rejects a v1 of the wrong length without throwing", () => {
    const body = JSON.stringify({ a: 1 });
    // timingSafeEqual throws a RangeError on a length mismatch, so this has to be a false
    expect(() => verifyWebhookSignature("t=1765280000,v1=abc", body, SECRET, 1765280000)).not.toThrow();
    expect(verifyWebhookSignature("t=1765280000,v1=abc", body, SECRET, 1765280000)).toBe(false);
  });

  it("rejects a signature outside the replay tolerance", () => {
    const body = JSON.stringify({ a: 1 });
    const header = signWebhook(body, SECRET, 1765280000);
    expect(verifyWebhookSignature(header, body, SECRET, 1765280000 + 301)).toBe(false);
    expect(verifyWebhookSignature(header, body, SECRET, 1765280000 + 300)).toBe(true);
  });
});

describe("webhook secret rotation", () => {
  let app: FastifyInstance;
  let token: string;
  const email = "webhook-owner@example.com";

  beforeAll(async () => {
    await initDb();
    app = await createApp({ logger: false, jwtSecret: "test-secret" });
    const res = await app.inject({
      method: "POST",
      url: "/api/auth/register",
      payload: { email, password: "Sup3rSecret!" },
    });
    expect(res.statusCode).toBe(201);
    token = (res.json() as { token: string }).token;
  });

  afterAll(async () => {
    await app.close();
  });

  it("creates a stored secret for an org that has no row yet", async () => {
    // A fresh user's org row does not exist until its settings are saved; the secret still
    // has to be stored, or every delivery would be signed with a different one.
    const before = await db.select({ org: users.org }).from(users).where(eq(users.email, email)).limit(1);
    expect(await db.select().from(orgs).where(eq(orgs.slug, before[0]!.org)).limit(1)).toHaveLength(0);

    const first = await app.inject({
      method: "POST",
      url: "/api/keys/webhook-secret/reveal",
      headers: { authorization: `Bearer ${token}` },
    });
    expect(first.statusCode).toBe(200);
    const s1 = (first.json() as { key: string }).key;
    expect(s1.startsWith("whsec_")).toBe(true);

    const stored = await db.select().from(orgs).where(eq(orgs.slug, before[0]!.org)).limit(1);
    expect(stored[0]?.webhookSecret).toBe(s1);
  });

  it("reveals a whsec_ secret and returns the same one again", async () => {
    const first = await app.inject({
      method: "POST",
      url: "/api/keys/webhook-secret/reveal",
      headers: { authorization: `Bearer ${token}` },
    });
    expect(first.statusCode).toBe(200);
    const s1 = (first.json() as { key: string }).key;
    expect(s1.startsWith("whsec_")).toBe(true);

    const second = await app.inject({
      method: "POST",
      url: "/api/keys/webhook-secret/reveal",
      headers: { authorization: `Bearer ${token}` },
    });
    expect((second.json() as { key: string }).key).toBe(s1);
  });

  it("rotate returns a new secret that reveal then hands out", async () => {
    const before = (await app.inject({
      method: "POST",
      url: "/api/keys/webhook-secret/reveal",
      headers: { authorization: `Bearer ${token}` },
    })).json() as { key: string };

    const rotated = await app.inject({
      method: "POST",
      url: "/api/keys/webhook-secret/rotate",
      headers: { authorization: `Bearer ${token}` },
    });
    expect(rotated.statusCode).toBe(200);
    const s2 = (rotated.json() as { key: string }).key;
    expect(s2.startsWith("whsec_")).toBe(true);
    expect(s2).not.toBe(before.key);

    const after = await app.inject({
      method: "POST",
      url: "/api/keys/webhook-secret/reveal",
      headers: { authorization: `Bearer ${token}` },
    });
    expect((after.json() as { key: string }).key).toBe(s2);
  });
});
