// Unit cases for the static demo's port of the API-key scope check (#134): the browser
// backend has to refuse and allow exactly what the real API does.
import { describe, expect, it } from "vitest";
import { apiKeyRouteAllowed } from "../services/api-key-scopes";

const DENIED = "API keys can only send and read traces - sign in to use this endpoint";

describe("apiKeyRouteAllowed (static demo)", () => {
  it("lets a replay key replay but not delete", () => {
    expect(apiKeyRouteAllowed("POST", "/traces/:id/replay", ["replay"])).toBeNull();
    expect(apiKeyRouteAllowed("DELETE", "/traces/:id", ["replay"])).toBe("This API key has no delete scope");
    expect(apiKeyRouteAllowed("DELETE", "/traces", ["replay"])).toBe("This API key has no delete scope");
  });

  it("lets a delete key call both delete routes but not replay", () => {
    expect(apiKeyRouteAllowed("DELETE", "/traces/:id", ["delete"])).toBeNull();
    expect(apiKeyRouteAllowed("DELETE", "/traces", ["delete"])).toBeNull();
    expect(apiKeyRouteAllowed("POST", "/traces/:id/replay", ["delete"])).toBe("This API key has no replay scope");
  });

  it("tells a write-only key that it has no replay or delete scope", () => {
    expect(apiKeyRouteAllowed("POST", "/traces/:id/replay", ["write"])).toBe("This API key has no replay scope");
    expect(apiKeyRouteAllowed("DELETE", "/traces/:id", ["write"])).toBe("This API key has no delete scope");
  });

  it("still refuses the org-wide trace wipe to keys that carry every scope", () => {
    expect(apiKeyRouteAllowed("DELETE", "/orgs/me/traces", ["write", "read", "export", "replay", "delete"])).toBe(DENIED);
  });
});
