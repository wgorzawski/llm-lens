// Boot-time schema sync (#117): "duplicate column name" is the normal case when
// initDb runs against a database of any age, but every other error must surface
// instead of leaving the schema silently short of columns.
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.hoisted(() => {
  process.env["DATABASE_URL"] = ":memory:";
  process.env["JWT_SECRET"] = "test-secret";
});

import { applySchemaStatement, client, initDb } from "../src/db/index";

beforeAll(async () => {
  await initDb();
});

describe("applySchemaStatement", () => {
  it("tolerates adding a column that already exists", async () => {
    await expect(
      applySchemaStatement(`ALTER TABLE users ADD COLUMN provider TEXT NOT NULL DEFAULT 'email'`),
    ).resolves.toBeUndefined();
  });

  it("rethrows real failures (missing table, broken SQL)", async () => {
    await expect(
      applySchemaStatement(`ALTER TABLE no_such_table ADD COLUMN x TEXT`),
    ).rejects.toThrow(/no such table/i);
    await expect(
      applySchemaStatement(`ALTER TABLE users ADD COLUMN`),
    ).rejects.toThrow();
  });
});

describe("initDb", () => {
  it("runs twice against the same database (schema sync is idempotent)", async () => {
    await expect(initDb()).resolves.toBeUndefined();
  });

  it("leaves the tolerated columns in place", async () => {
    const res = await client.execute(`PRAGMA table_info(users)`);
    const names = res.rows.map((r) => String(r["name"]));
    expect(names).toContain("provider");
    expect(names).toContain("totp_recovery_codes");
  });
});
