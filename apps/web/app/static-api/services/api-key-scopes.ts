// Port of apps/api/src/services/api-key-scopes.ts: API keys may only send and read traces.

const INGEST_ROUTES: readonly string[] = [
  "POST /traces/openai",
  "POST /traces/:provider",
  "POST /traces/anthropic",
  "POST /traces/vercel-ai",
];
const READ_ROUTES: readonly string[] = ["GET /traces", "GET /traces/:id", "GET /traces/:id/notes", "GET /orgs/me/stats"];
const EXPORT_ROUTES: readonly string[] = ["GET /export/traces", "GET /export/usage"];
const REPLAY_ROUTES: readonly string[] = ["POST /traces/:id/replay"];
const DELETE_ROUTES: readonly string[] = ["DELETE /traces/:id", "DELETE /traces"];

/** Returns an error message when the key may not call this route, null when it may */
export function apiKeyRouteAllowed(method: string, route: string, scopes: string[]): string | null {
  const key = `${method} ${route}`;
  if (INGEST_ROUTES.includes(key)) return scopes.includes("write") ? null : "This API key has no write scope";
  if (READ_ROUTES.includes(key)) return scopes.includes("read") ? null : "This API key has no read scope";
  if (EXPORT_ROUTES.includes(key)) {
    return scopes.includes("export") || scopes.includes("read") ? null : "This API key has no export scope";
  }
  if (REPLAY_ROUTES.includes(key)) return scopes.includes("replay") ? null : "This API key has no replay scope";
  if (DELETE_ROUTES.includes(key)) return scopes.includes("delete") ? null : "This API key has no delete scope";
  return "API keys can only send and read traces - sign in to use this endpoint";
}
