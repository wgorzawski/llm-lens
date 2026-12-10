// The `replay` and `delete` scopes (#134): what a key may call, and that the owner's role
// checks still apply on top. These run without the Fastify harness - the hooks that turn
// these answers into 403s call exactly these two functions.
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.hoisted(() => {
  process.env["DATABASE_URL"] = ":memory:";
  process.env["JWT_SECRET"] = "test-secret";
});

import { apiKeyRouteAllowed } from "../src/services/api-key-scopes";
import { checkRole } from "../src/services/roles";
import { initDb, db } from "../src/db/index";
import { orgMembers, users } from "../src/db/schema";
import { eq } from "drizzle-orm";

const DENIED = "API keys can only send and read traces - sign in to use this endpoint";
const USER_ID = "550e8400-e29b-41d4-a716-446655440020";

describe("apiKeyRouteAllowed", () => {
  it("lets a replay key replay but not delete", () => {
    expect(apiKeyRouteAllowed("POST", "/api/traces/:id/replay", ["replay"])).toBeNull();
    expect(apiKeyRouteAllowed("DELETE", "/api/traces/:id", ["replay"])).toBe("This API key has no delete scope");
    expect(apiKeyRouteAllowed("DELETE", "/api/traces", ["replay"])).toBe("This API key has no delete scope");
  });

  it("lets a delete key call both delete routes but not replay", () => {
    expect(apiKeyRouteAllowed("DELETE", "/api/traces/:id", ["delete"])).toBeNull();
    expect(apiKeyRouteAllowed("DELETE", "/api/traces", ["delete"])).toBeNull();
    expect(apiKeyRouteAllowed("POST", "/api/traces/:id/replay", ["delete"])).toBe("This API key has no replay scope");
  });

  it("tells a write-only key that it has no replay or delete scope", () => {
    expect(apiKeyRouteAllowed("POST", "/api/traces/:id/replay", ["write"])).toBe("This API key has no replay scope");
    expect(apiKeyRouteAllowed("DELETE", "/api/traces/:id", ["write"])).toBe("This API key has no delete scope");
    expect(apiKeyRouteAllowed("DELETE", "/api/traces", ["write"])).toBe("This API key has no delete scope");
  });

  it("still refuses the org-wide trace wipe to keys that carry every scope", () => {
    expect(apiKeyRouteAllowed("DELETE", "/api/orgs/me/traces", ["write", "read", "export", "replay", "delete"])).toBe(DENIED);
  });

  it("ignores a trailing slash and keeps the other scopes as they were", () => {
    expect(apiKeyRouteAllowed("DELETE", "/api/traces/", ["delete"])).toBeNull();
    expect(apiKeyRouteAllowed("POST", "/api/traces/:provider", ["write"])).toBeNull();
    expect(apiKeyRouteAllowed("GET", "/api/traces", ["delete"])).toBe("This API key has no read scope");
  });
});

describe("the role hook on top of the scope", () => {
  beforeAll(async () => {
    await initDb();
    await db.insert(users).values({ id: USER_ID, email: "role-scope@example.com", org: "scope-team" });
    await db.insert(orgMembers).values({
      id: "om-scope-1",
      orgSlug: "scope-team",
      userId: USER_ID,
      email: "role-scope@example.com",
      role: "member",
      status: "active",
    });
  });

  afterAll(async () => {
    // nothing to close: the database is the in-memory one from initDb()
  });

  it("refuses delete to a delete-scoped key whose owner is only a member", async () => {
    // The docs promise this: the key carries the scope, the owner still needs `admin`
    expect(apiKeyRouteAllowed("DELETE", "/api/traces/:id", ["delete"])).toBeNull();
    expect(await checkRole(USER_ID, "DELETE", "/api/traces/:id")).toContain("needs admin or higher");
    expect(await checkRole(USER_ID, "DELETE", "/api/traces")).toContain("needs admin or higher");
  });

  it("lets the same member replay, which only needs the member role", async () => {
    expect(await checkRole(USER_ID, "POST", "/api/traces/:id/replay")).toBeNull();
  });

  it("allows delete once the owner is an admin", async () => {
    await db.update(orgMembers).set({ role: "admin" }).where(eq(orgMembers.id, "om-scope-1"));
    expect(await checkRole(USER_ID, "DELETE", "/api/traces/:id")).toBeNull();
  });
});
