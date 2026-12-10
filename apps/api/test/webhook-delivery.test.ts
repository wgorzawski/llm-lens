// What a delivery actually carries (#135): the signature header on a signed webhook, and
// the best-effort fallback when the org secret cannot be read. safe-fetch is mocked, so no
// request leaves the process; everything else runs against the in-memory harness.
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.hoisted(() => {
  process.env["DATABASE_URL"] = ":memory:";
  process.env["JWT_SECRET"] = "test-secret";
});

interface Sent {
  url: string;
  headers: Record<string, string>;
  body: string;
}

const sent = vi.hoisted(() => [] as Sent[]);

vi.mock("../src/services/safe-fetch", () => ({
  safeFetch: vi.fn(async (url: string, init: { headers?: Record<string, string>; body?: string } = {}) => {
    sent.push({ url, headers: init.headers ?? {}, body: init.body ?? "" });
    return { ok: true, status: 200, body: { cancel: () => undefined } };
  }),
}));

import { createApp } from "../src/app";
import { initDb, db, client } from "../src/db/index";
import { orgs, users } from "../src/db/schema";
import { eq } from "drizzle-orm";
import { createApiKey, getOrCreateWebhookSecret } from "../src/db/api-keys.repository";
import { verifyWebhookSignature } from "../src/services/notify";
import type { FastifyInstance } from "fastify";

const USER_ID = "550e8400-e29b-41d4-a716-446655440010";
const HOOK = "https://receiver.example.com/llm-lens";

const log = (id: string) => ({
  request: { model: "gpt-4o", messages: [{ role: "user", content: "hi" }] },
  response: {
    id,
    object: "chat.completion",
    created: 1715700000,
    model: "gpt-4o-2024-08-06",
    choices: [{ index: 0, message: { role: "assistant", content: "hello" }, finish_reason: "stop" }],
    usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
  },
  timestamp: 1715700000000,
  durationMs: 100,
});

let app: FastifyInstance;
let writeKey: string;
let orgSlug: string;

beforeAll(async () => {
  await initDb();
  app = await createApp({ logger: false, jwtSecret: "test-secret" });

  // A user without an orgs row: the row is only written when the org settings are saved,
  // so this is the state every fresh install is in.
  await db.insert(users).values({
    id: USER_ID,
    email: "webhook-delivery@example.com",
    preferences: JSON.stringify({ outboundWebhookUrl: HOOK }),
  });
  const row = await db.select({ org: users.org }).from(users).where(eq(users.id, USER_ID)).limit(1);
  orgSlug = row[0]!.org;
  writeKey = (await createApiKey(USER_ID, "write-only", "production", ["write"])).key;
});

afterAll(async () => {
  await app.close();
});

describe("trace.created delivery", () => {
  it("carries a signature the receiver can verify with the org secret", async () => {
    sent.length = 0;
    const res = await app.inject({
      method: "POST",
      url: "/api/traces/openai",
      headers: { authorization: `Bearer ${writeKey}` },
      payload: log("chatcmpl-signed-1"),
    });
    expect(res.statusCode).toBe(201);
    await vi.waitFor(() => expect(sent.length).toBe(1));

    const delivery = sent[0]!;
    expect(delivery.url).toBe(HOOK);
    expect(delivery.headers["Content-Type"]).toBe("application/json");

    // The secret was created on the ingest itself and stored, not made up per delivery
    const org = await db.select().from(orgs).where(eq(orgs.slug, orgSlug)).limit(1);
    const secret = org[0]?.webhookSecret;
    expect(secret).toMatch(/^whsec_/);
    expect(await getOrCreateWebhookSecret(orgSlug)).toBe(secret);

    const header = delivery.headers["X-LLM-Lens-Signature"]!;
    expect(header).toMatch(/^t=\d+,v1=[0-9a-f]{64}$/);
    expect(verifyWebhookSignature(header, delivery.body, secret!)).toBe(true);
    expect(JSON.parse(delivery.body).event).toBe("trace.created");
  });

  it("still delivers unsigned, and does not fail the ingest, when the secret lookup throws", async () => {
    // Delivery is best effort: the trace is already stored, so a broken lookup must not
    // turn the ingest into a 500 (the client would retry and duplicate the trace).
    await client.execute("DROP TABLE orgs");
    sent.length = 0;

    const res = await app.inject({
      method: "POST",
      url: "/api/traces/openai",
      headers: { authorization: `Bearer ${writeKey}` },
      payload: log("chatcmpl-unsigned-1"),
    });
    expect(res.statusCode).toBe(201);
    await vi.waitFor(() => expect(sent.length).toBe(1));
    expect(sent[0]!.headers["X-LLM-Lens-Signature"]).toBeUndefined();
    expect(JSON.parse(sent[0]!.body).trace.id).toBeDefined();
  });
});
