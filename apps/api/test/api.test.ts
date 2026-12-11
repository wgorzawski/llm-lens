// Close-to-the-API tests: the Fastify app is built against a temporary
// SQLite database (see DATABASE_URL below) and called with server.inject(),
// so regressions surface without a browser (#83).
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

// DATABASE_URL and JWT_SECRET are read at module scope of src/db/index.ts, so
// they must be set before the app is imported. The suite runs against one
// in-memory SQLite database shared by all tests.
vi.hoisted(() => {
  process.env["DATABASE_URL"] = ":memory:";
  process.env["JWT_SECRET"] = "test-secret";
});

import { createApp } from "../src/app";
import { initDb, db, client } from "../src/db/index";
import { users } from "../src/db/schema";
import { createApiKey } from "../src/db/api-keys.repository";
import { insertTrace } from "../src/db/repository";
import { enforceRetention } from "../src/services/retention";
import type { FastifyInstance } from "fastify";

const USER_ID = "550e8400-e29b-41d4-a716-446655440000";

const validOpenAILog = {
  request: { model: "gpt-4o", messages: [{ role: "user", content: "What is 2+2?" }] },
  response: {
    id: "chatcmpl-test-1",
    object: "chat.completion",
    created: 1715700000,
    model: "gpt-4o-2024-08-06",
    choices: [{ index: 0, message: { role: "assistant", content: "2 + 2 = 4." }, finish_reason: "stop" }],
    usage: { prompt_tokens: 13, completion_tokens: 9, total_tokens: 22 },
  },
  timestamp: 1715700000000,
  durationMs: 410,
};

let app: FastifyInstance;
let writeKey: string;
let readKey: string;

beforeAll(async () => {
  await initDb();
  app = await createApp({ logger: false, jwtSecret: "test-secret" });

  await db.insert(users).values({ id: USER_ID, email: "tests@example.com" });
  writeKey = (await createApiKey(USER_ID, "write-only", "production", ["write"])).key;
  readKey = (await createApiKey(USER_ID, "read-only", "production", ["read"])).key;
});

afterAll(async () => {
  await app.close();
});

describe("POST /api/traces/:provider", () => {
  it("stores a valid log and returns 201", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/traces/openai",
      headers: { authorization: `Bearer ${writeKey}` },
      payload: validOpenAILog,
    });
    expect(res.statusCode).toBe(201);
    expect(res.json().metadata.model).toBe("gpt-4o-2024-08-06");
  });

  it("rejects an unknown provider with 404", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/traces/not-a-provider",
      headers: { authorization: `Bearer ${writeKey}` },
      payload: validOpenAILog,
    });
    expect(res.statusCode).toBe(404);
    expect(res.json().error).toContain("Unknown provider");
  });

  it("returns 409 for a repeated trace id", async () => {
    // The trace id comes from response.id, so the same response posted twice collides.
    const payload = { ...validOpenAILog, response: { ...validOpenAILog.response, id: "chatcmpl-dup-1" } };
    const first = await app.inject({
      method: "POST",
      url: "/api/traces/openai",
      headers: { authorization: `Bearer ${writeKey}` },
      payload,
    });
    expect(first.statusCode).toBe(201);
    const second = await app.inject({
      method: "POST",
      url: "/api/traces/openai",
      headers: { authorization: `Bearer ${writeKey}` },
      payload,
    });
    expect(second.statusCode).toBe(409);
    expect(second.json().error).toBe("Trace could not be stored");
  });
});

describe("API key scopes", () => {
  it("a key without the write scope cannot ingest", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/traces/openai",
      headers: { authorization: `Bearer ${readKey}` },
      payload: validOpenAILog,
    });
    expect(res.statusCode).toBe(403);
    expect(res.json().error).toBe("This API key has no write scope");
  });

  it("a key without the read scope cannot list", async () => {
    const res = await app.inject({
      method: "GET",
      url: "/api/traces",
      headers: { authorization: `Bearer ${writeKey}` },
    });
    expect(res.statusCode).toBe(403);
    expect(res.json().error).toBe("This API key has no read scope");
  });

  it("a key with the read scope can list", async () => {
    const res = await app.inject({
      method: "GET",
      url: "/api/traces",
      headers: { authorization: `Bearer ${readKey}` },
    });
    expect(res.statusCode).toBe(200);
    expect(Array.isArray(res.json().traces)).toBe(true);
  });

  it("an invalid key is rejected with 401", async () => {
    const res = await app.inject({
      method: "GET",
      url: "/api/traces",
      headers: { authorization: "Bearer llmlens_sk_prod_not-a-real-key" },
    });
    expect(res.statusCode).toBe(401);
  });
});

describe("retention", () => {
  it("removes traces older than the configured retention and keeps fresh ones", async () => {
    await db.insert(users).values({ id: "550e8400-e29b-41d4-a716-446655440001", email: "old@example.com", org: "retention-test" });
    await client.execute(`INSERT INTO orgs (slug, name, retention_days) VALUES ('retention-test', 'Retention Test', 7)`);
    const old = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
    const fresh = new Date().toISOString();
    for (const [id, timestamp] of [["trace-old", old], ["trace-fresh", fresh]] as const) {
      await insertTrace(
        {
          id,
          timestamp,
          messages: [{ role: "user", content: "hi" }],
          usage: { inputTokens: 1, outputTokens: 1 },
          metadata: { provider: "openai", model: "gpt-4o", durationMs: 10 },
        },
        "550e8400-e29b-41d4-a716-446655440001",
      );
    }

    await enforceRetention(0);

    const remaining = await client.execute(`SELECT id FROM traces WHERE user_id = '550e8400-e29b-41d4-a716-446655440001'`);
    expect(remaining.rows.map((r) => r.id)).toEqual(["trace-fresh"]);
  });
});
