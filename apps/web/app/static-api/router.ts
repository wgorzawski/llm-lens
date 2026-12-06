import type { StaticDb } from "./db";
import { fail, STATUS } from "./http";
import { verifyToken } from "./lib/token";
import { findApiKeyByRawKey } from "./repo/keys";
import { findUserById } from "./repo/users";
import { apiKeyRouteAllowed } from "./services/api-key-scopes";
import { checkTokenPayload } from "./services/auth-tokens";
import { checkRole } from "./services/roles";

// Request pipeline of apps/api/src/index.ts for the static demo: route matching (static
// path segments win over parameters, like Fastify's router), authentication (session
// token or API key), the organization role check, then the handler.

export interface AuthUser {
  userId: string;
  email: string;
  sid?: string;
  apiKeyEnv?: string;
}

export interface StaticRequest {
  method: string;
  /** Path below /api, e.g. "/traces/abc" */
  path: string;
  query: URLSearchParams;
  body: unknown;
  headers: Record<string, string>;
}

export interface RequestContext {
  db: StaticDb;
  method: string;
  /** The matched route pattern, e.g. "/traces/:id" */
  route: string;
  params: Record<string, string>;
  query: URLSearchParams;
  body: unknown;
  user: AuthUser | null;
  userAgent: string;
  /** Where the web app lives (invite links) */
  appUrl: string;
}

export interface AuthedContext extends RequestContext {
  user: AuthUser;
}

export type Handler = (ctx: AuthedContext) => unknown;
export type PublicHandler = (ctx: RequestContext) => unknown;

export type Route =
  | { method: string; path: string; public?: false; handler: Handler }
  | { method: string; path: string; public: true; handler: PublicHandler };

interface Match {
  route: Route;
  params: Record<string, string>;
  /** 1 per static segment, 0 per parameter - compared left to right */
  specificity: number[];
}

const API_KEY_PREFIX = "Bearer llmlens_sk_";
const BEARER = "Bearer ";

function segments(path: string): string[] {
  return path.split("/").filter(Boolean);
}

function matchRoute(route: Route, method: string, pathSegments: string[]): Match | null {
  const pattern = segments(route.path);
  if (route.method !== method || pattern.length !== pathSegments.length) return null;
  const matches = pattern.every((part, i) => part.startsWith(":") || part === pathSegments[i]);
  if (!matches) return null;
  const params = Object.fromEntries(
    pattern.flatMap((part, i) => (part.startsWith(":") ? [[part.slice(1), decodeURIComponent(pathSegments[i] ?? "")]] : [])),
  );
  return { route, params, specificity: pattern.map((part) => (part.startsWith(":") ? 0 : 1)) };
}

function moreSpecific(a: Match, b: Match): number {
  const diff = a.specificity.findIndex((s, i) => s !== b.specificity[i]);
  return diff < 0 ? 0 : (b.specificity[diff] ?? 0) - (a.specificity[diff] ?? 0);
}

export function findRoute(routes: Route[], method: string, path: string): Match | null {
  const pathSegments = segments(path);
  const matches = routes.flatMap((route) => matchRoute(route, method, pathSegments) ?? []);
  return matches.sort(moreSpecific)[0] ?? null;
}

async function authenticateApiKey(db: StaticDb, header: string, method: string, route: string): Promise<AuthUser> {
  const key = await findApiKeyByRawKey(db, header.slice(BEARER.length));
  const user = key?.status === "active" ? findUserById(db, key.userId) : null;
  if (!key || !user) return fail(STATUS.unauthorized, "Invalid API key");
  const scopeError = apiKeyRouteAllowed(method, route, key.scopes);
  if (scopeError) fail(STATUS.forbidden, scopeError);
  db.update("apiKeys", (k) => k.id === key.id, { lastUsedAt: db.now() });
  return { userId: user.id, email: user.email, apiKeyEnv: key.env };
}

function authenticateSession(db: StaticDb, header: string | undefined): AuthUser {
  if (!header?.startsWith(BEARER)) return fail(STATUS.unauthorized, "No Authorization was found in request.headers");
  const payload = verifyToken(header.slice(BEARER.length), db.now());
  if (!payload) return fail(STATUS.unauthorized, "Authorization token is invalid: The token signature is invalid.");
  const tokenError = checkTokenPayload(db, payload);
  if (tokenError) fail(STATUS.unauthorized, tokenError);
  return { userId: payload.userId, email: payload.email, sid: payload.sid };
}

export async function authenticate(db: StaticDb, req: StaticRequest, route: string): Promise<AuthUser> {
  const header = req.headers["authorization"];
  if (header?.startsWith(API_KEY_PREFIX)) return authenticateApiKey(db, header, req.method, route);
  return authenticateSession(db, header);
}

export async function dispatch(
  db: StaticDb,
  routes: Route[],
  req: StaticRequest,
  env: { userAgent: string; appUrl: string },
): Promise<unknown> {
  const match = findRoute(routes, req.method, req.path);
  if (!match) return fail(STATUS.notFound, `Route ${req.method}:/api${req.path} not found`);
  const base: RequestContext = {
    db,
    method: req.method,
    route: match.route.path,
    params: match.params,
    query: req.query,
    body: req.body,
    user: null,
    userAgent: env.userAgent,
    appUrl: env.appUrl,
  };
  if (match.route.public) return match.route.handler(base);

  const user = await authenticate(db, req, match.route.path);
  const roleError = checkRole(db, user.userId, req.method, match.route.path);
  if (roleError) fail(STATUS.forbidden, roleError);
  return match.route.handler({ ...base, user });
}
