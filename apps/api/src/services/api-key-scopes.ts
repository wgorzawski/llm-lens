// What an API key (`llmlens_sk_...`) may call. Keys live in application configs and
// CI secrets, so they only get the trace endpoints: "write" sends traces, "read" reads
// them, "replay" re-runs one, and "delete" removes traces. Everything else (account,
// org, keys) needs a signed-in user. The key's owner still passes the role checks
// that guard those routes for signed-in users.

const INGEST_ROUTES = new Set([
  "POST /api/traces/openai",
  // every other OpenAI-compatible provider
  "POST /api/traces/:provider",
  "POST /api/traces/anthropic",
  "POST /api/traces/vercel-ai",
]);

const READ_ROUTES = new Set([
  "GET /api/traces",
  "GET /api/traces/:id",
  "GET /api/traces/:id/notes",
  "GET /api/orgs/me/stats",
]);

const EXPORT_ROUTES = new Set(["GET /api/export/traces", "GET /api/export/usage"]);

const REPLAY_ROUTES = new Set(["POST /api/traces/:id/replay"]);

const DELETE_ROUTES = new Set(["DELETE /api/traces/:id", "DELETE /api/traces"]);

/** Returns an error message when the key may not call this route, null when it may */
export function apiKeyRouteAllowed(method: string, routeUrl: string | undefined, scopes: string[]): string | null {
  const route = `${method} ${(routeUrl ?? "").replace(/\/$/, "")}`;
  if (INGEST_ROUTES.has(route)) return scopes.includes("write") ? null : "This API key has no write scope";
  if (READ_ROUTES.has(route)) return scopes.includes("read") ? null : "This API key has no read scope";
  if (EXPORT_ROUTES.has(route)) {
    return scopes.includes("export") || scopes.includes("read") ? null : "This API key has no export scope";
  }
  if (REPLAY_ROUTES.has(route)) return scopes.includes("replay") ? null : "This API key has no replay scope";
  if (DELETE_ROUTES.has(route)) return scopes.includes("delete") ? null : "This API key has no delete scope";
  return "API keys can only send and read traces - sign in to use this endpoint";
}
