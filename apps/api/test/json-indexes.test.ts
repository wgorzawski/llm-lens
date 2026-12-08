// Expression indexes for the JSON fields the trace list filters and sorts on
// (#118). The plans below are checked against a seeded database with ANALYZE,
// mirroring what the planner sees in production.
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.hoisted(() => {
  process.env["DATABASE_URL"] = ":memory:";
  process.env["JWT_SECRET"] = "test-secret";
});

import { createApp } from "../src/app";
import { client, initDb } from "../src/db/index";
import type { FastifyInstance } from "fastify";

let app: FastifyInstance;

async function plan(sql: string): Promise<string> {
  const res = await client.execute(`EXPLAIN QUERY PLAN ${sql}`);
  return res.rows.map((r) => Object.values(r).join(" | ")).join("\n");
}

beforeAll(async () => {
  await initDb();
  app = await createApp({ logger: false, jwtSecret: "test-secret" });

  // Three users, varied sessions: with real-ish stats the planner picks indexes
  // over scans (with a single user and env it may legitimately prefer a scan).
  await client.execute(`
    WITH RECURSIVE seq(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM seq WHERE i < 9000)
    INSERT INTO traces (id, user_id, timestamp, provider, model, messages, usage, metadata)
    SELECT
      'tr_' || i,
      'u' || (i % 3),
      datetime('now', '-' || i || ' seconds'),
      'openai', 'gpt-4o',
      '[{"role":"user","content":"hi"}]',
      '{"inputTokens":10,"outputTokens":5}',
      '{"durationMs":' || (i % 3000) || ',"costUsd":' || ((i % 50) * 0.001) ||
        ',"env":"production","sessionId":"s_' || (i % 40) || '"}'
    FROM seq
  `);
  await client.execute(`ANALYZE`);
});

afterAll(async () => {
  await app.close();
});

describe("expression indexes on JSON fields (#118)", () => {
  it("serves the env filter without a table scan", async () => {
    const p = await plan(`SELECT id FROM traces WHERE user_id = 'u1' AND json_extract(metadata, '$.env') = 'production' LIMIT 50`);
    expect(p).toContain("idx_traces_user_env");
    expect(p).not.toContain("SCAN traces");
  });

  it("serves the session filter without a table scan", async () => {
    const p = await plan(`SELECT id FROM traces WHERE user_id = 'u1' AND json_extract(metadata, '$.sessionId') = 's_3' LIMIT 50`);
    expect(p).toContain("idx_traces_user_session");
    expect(p).not.toContain("SCAN traces");
  });

  it("serves the latency sort without a temp b-tree", async () => {
    const p = await plan(`SELECT id, metadata FROM traces WHERE user_id = 'u1' ORDER BY json_extract(metadata, '$.durationMs') DESC LIMIT 50`);
    expect(p).toContain("idx_traces_user_duration");
    expect(p).not.toContain("TEMP B-TREE");
  });

  it("serves the cost sort without a temp b-tree", async () => {
    const p = await plan(`SELECT id, metadata FROM traces WHERE user_id = 'u1' ORDER BY json_extract(metadata, '$.costUsd') DESC LIMIT 50`);
    expect(p).toContain("idx_traces_user_cost");
    expect(p).not.toContain("TEMP B-TREE");
  });
});
