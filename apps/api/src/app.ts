// Builds the Fastify app: plugins, auth hooks, controllers and error shape.
// Split out of index.ts so tests can build the app against a temporary
// SQLite database and call it with server.inject() (#83) — index.ts keeps
// only the process-level startup (listen, timers, signals, backups).
import "reflect-metadata";
import Fastify from "fastify";
import cors from "@fastify/cors";
import jwt from "@fastify/jwt";
import rateLimit from "@fastify/rate-limit";
import multipart from "@fastify/multipart";
import staticPlugin from "@fastify/static";
import oauth2Plugin, { type OAuth2Namespace } from "@fastify/oauth2";
import { mkdirSync } from "node:fs";
import { bootstrap } from "fastify-decorators";
import { client } from "./db/index";
import { TracesController } from "./controllers/traces.controller";
import { AuthController } from "./controllers/auth.controller";
import { ApiKeysController } from "./controllers/api-keys.controller";
import { UsersController } from "./controllers/users.controller";
import { SessionsController } from "./controllers/sessions.controller";
import { OrgsController } from "./controllers/orgs.controller";
import { ExportController } from "./controllers/export.controller";
import { AnalyticsController } from "./controllers/analytics.controller";
import { findUserById } from "./db/users.repository";
import { hashKey, findApiKeyByHash, touchApiKey } from "./db/api-keys.repository";
import { bodyLimitBytes } from "./services/instance";
import { apiKeyRouteAllowed } from "./services/api-key-scopes";
import { checkTokenPayload } from "./services/auth-tokens";
import { checkRole } from "./services/roles";
import { UPLOADS_DIR } from "./services/uploads";

declare module "fastify" {
  interface FastifyInstance {
    googleOAuth2: OAuth2Namespace;
    githubOAuth2: OAuth2Namespace;
  }
}

function parseScopes(raw: string): string[] {
  try {
    const scopes: unknown = JSON.parse(raw);
    return Array.isArray(scopes) ? scopes.map(String) : [];
  } catch {
    return [];
  }
}

// TRUST_PROXY: "true", a number of proxy hops, or comma-separated IPs/CIDRs. Default false, so
// X-Forwarded-For from clients is ignored (rate limits and session IPs use the socket address).
function parseTrustProxy(raw: string | undefined): boolean | number | string[] {
  const v = (raw ?? "").trim();
  if (!v || v.toLowerCase() === "false") return false;
  if (v.toLowerCase() === "true") return true;
  if (/^\d+$/.test(v)) return parseInt(v, 10);
  return v.split(",").map((p) => p.trim()).filter(Boolean);
}

export interface CreateAppOptions {
  /** Fastify logger option; tests pass false to keep output quiet. */
  logger?: boolean;
  /** Secret for @fastify/jwt. Required — the server refuses to start without one. */
  jwtSecret: string;
  /** Directory served at /uploads; created if missing. Defaults to UPLOADS_DIR. */
  uploadsDir?: string;
  /** Origins allowed to call the API from a browser. Empty means same-origin only. */
  corsOrigins?: string[];
  /** Public API URL used to build OAuth callback URIs. */
  apiUrl?: string;
  /** Value handed to the trustProxy option; tests keep it off. */
  trustProxy?: boolean | number | string[];
}

export async function createApp(options: CreateAppOptions) {
  const uploadsDir = options.uploadsDir ?? UPLOADS_DIR;
  const apiUrl = options.apiUrl ?? process.env["API_URL"] ?? "http://localhost:3001";
  const corsOrigins = options.corsOrigins ?? [];

  const app = Fastify({
    logger: options.logger ?? true,
    bodyLimit: bodyLimitBytes,
    ...({ trustProxy: options.trustProxy ?? parseTrustProxy(process.env["TRUST_PROXY"]) } as { trustProxy: boolean }),
  });

  // CORS_ORIGINS (comma-separated) limits which sites may call the API from a browser -
  // set it to the web app's URL in production. SDKs sending traces from servers aren't affected.
  await app.register(cors, {
    origin: corsOrigins.length ? corsOrigins : true,
    methods: ["GET", "HEAD", "POST", "PATCH", "PUT", "DELETE"],
  });
  await app.register(rateLimit, { global: false });
  await app.register(multipart, { limits: { fileSize: 2 * 1024 * 1024 } });
  mkdirSync(uploadsDir, { recursive: true });
  await app.register(staticPlugin, {
    root: uploadsDir,
    prefix: "/uploads/",
    setHeaders: (res) => {
      res.setHeader("X-Content-Type-Options", "nosniff");
      res.setHeader("Content-Security-Policy", "default-src 'none'; sandbox");
    },
  });

  await app.register(jwt, { secret: options.jwtSecret });

  await app.register(oauth2Plugin, {
    name: "googleOAuth2",
    credentials: {
      client: {
        id: process.env["GOOGLE_CLIENT_ID"] ?? "",
        secret: process.env["GOOGLE_CLIENT_SECRET"] ?? "",
      },
      auth: {
        authorizeHost: "https://accounts.google.com",
        authorizePath: "/o/oauth2/v2/auth",
        tokenHost: "https://www.googleapis.com",
        tokenPath: "/oauth2/v4/token",
      },
    },
    startRedirectPath: "/api/auth/google",
    callbackUri: `${apiUrl}/api/auth/google/callback`,
    scope: ["profile", "email"],
  });

  await app.register(oauth2Plugin, {
    name: "githubOAuth2",
    credentials: {
      client: {
        id: process.env["GITHUB_CLIENT_ID"] ?? "",
        secret: process.env["GITHUB_CLIENT_SECRET"] ?? "",
      },
      auth: {
        tokenHost: "https://github.com",
        tokenPath: "/login/oauth/access_token",
        authorizePath: "/login/oauth/authorize",
      },
    },
    startRedirectPath: "/api/auth/github",
    callbackUri: `${apiUrl}/api/auth/github/callback`,
    scope: ["user:email"],
  });

  app.addHook("preHandler", async (request, reply) => {
    if (request.url.startsWith("/api/auth") || request.url === "/health") return;
    if (request.method === "GET" && /^\/api\/orgs\/invites\/[^/]+$/.test(request.url)) return;
    if (request.method === "POST" && request.url === "/api/analytics/ping") return;

    const authHeader = request.headers.authorization;
    if (authHeader?.startsWith("Bearer llmlens_sk_")) {
      const rawKey = authHeader.slice("Bearer ".length);
      const key = await findApiKeyByHash(hashKey(rawKey));
      if (!key || key.status !== "active") return reply.status(401).send({ error: "Invalid API key" });
      const user = await findUserById(key.userId);
      if (!user) return reply.status(401).send({ error: "Invalid API key" });
      // API keys are for sending and reading traces - never for account, org or key management
      const scopeError = apiKeyRouteAllowed(request.method, request.routeOptions.url, parseScopes(key.scopes));
      if (scopeError) return reply.status(403).send({ error: scopeError });
      request.user = { userId: user.id, email: user.email, apiKeyEnv: key.env };
      void touchApiKey(key.id).catch(() => { /* non-critical */ });
      return;
    }

    await request.jwtVerify();
    const tokenError = await checkTokenPayload(request.user);
    if (tokenError) return reply.status(401).send({ error: tokenError });
  });

  // Organization roles (viewer / member / admin / owner) - see services/roles.ts
  app.addHook("preHandler", async (request, reply) => {
    if (!request.user?.userId) return;
    const roleError = await checkRole(request.user.userId, request.method, request.routeOptions.url);
    if (roleError) return reply.status(403).send({ error: roleError });
  });

  await app.register(bootstrap, {
    prefix: "/api",
    controllers: [
      TracesController,
      AuthController,
      ApiKeysController,
      UsersController,
      SessionsController,
      OrgsController,
      ExportController,
      AnalyticsController,
    ],
  });

  // Normalize all unhandled errors to { error: string } so clients always get
  // a consistent shape regardless of which plugin or hook threw.
  app.setErrorHandler((err: { statusCode?: number; message: string }, _request, reply) => {
    const status = err.statusCode ?? 500;
    const message = status < 500 ? err.message : "Internal server error";
    if (status >= 500) app.log.error(err);
    return reply.status(status).send({ error: message });
  });

  app.get("/health", async (_request, reply) => {
    try {
      await client.execute("SELECT 1");
      return { status: "ok" };
    } catch {
      return reply.status(503).send({ status: "error", error: "database unavailable" });
    }
  });

  return app;
}
