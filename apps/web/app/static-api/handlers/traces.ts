import { parseAnthropicLog, parseOpenAILog, parseVercelAILog } from "@llm-lens/parsers";
import { OPENAI_COMPATIBLE_PROVIDERS } from "@llm-lens/types";
import type { AnthropicRawLog, OpenAICompatibleProvider, OpenAIRawLog, TraceProvider, UnifiedTrace, VercelAIRawLog } from "@llm-lens/types";
import type { AuthedContext, Route } from "../router";
import type { NoteRecord, TraceStatus } from "../records";
import { fail, STATUS } from "../http";
import {
  addNote, deleteTraces, getTrace, insertTrace, listFacets, listNotes, listTraces, setStarred,
  LATENCY_BUCKETS, TRACE_SORTS, TRACE_STATUSES, type LatencyBucket, type ListResult, type TraceFacets, type TraceSort,
} from "../repo/traces";
import { ingest } from "../services/ingest";
import { replayTrace } from "../services/replay";
import { bodyOf, NO_CONTENT, param } from "./common";

// Port of apps/api/src/controllers/traces.controller.ts

const MAX_LIMIT = 500;
const DEFAULT_LIMIT = 50;
const TRACE_NOT_FOUND = "Trace not found";
const ONE_TRACE = "/traces/:id";

function oneOf<TValue extends string>(allowed: readonly TValue[], value: string | null): TValue | undefined {
  return allowed.find((v) => v === value);
}

function intParam(query: URLSearchParams, key: string): number {
  const raw = query.get(key);
  return raw === null ? Number.NaN : Number.parseInt(raw, 10);
}

function list(ctx: AuthedContext): ListResult {
  const q = ctx.query;
  const limit = intParam(q, "limit");
  const offset = intParam(q, "offset");
  return listTraces(ctx.db, {
    limit: Number.isFinite(limit) ? Math.min(Math.max(limit, 1), MAX_LIMIT) : DEFAULT_LIMIT,
    offset: Number.isFinite(offset) ? Math.max(offset, 0) : 0,
    provider: (q.get("provider") || undefined) as TraceProvider | undefined,
    model: q.get("model") || undefined,
    status: oneOf<TraceStatus>(TRACE_STATUSES, q.get("status")),
    latency: oneOf<LatencyBucket>(LATENCY_BUCKETS, q.get("latency")),
    from: q.get("from") || undefined,
    to: q.get("to") || undefined,
    q: q.get("q") || undefined,
    sort: oneOf<TraceSort>(TRACE_SORTS, q.get("sort")),
    name: q.get("name") || undefined,
    env: q.get("env") || undefined,
    sessionId: q.get("sessionId") || undefined,
    includeRaw: q.get("include") === "raw",
    userId: ctx.user.userId,
  });
}

function facets(ctx: AuthedContext): TraceFacets {
  return listFacets(ctx.db, ctx.user.userId);
}

function requireTrace(ctx: AuthedContext): UnifiedTrace {
  return getTrace(ctx.db, param(ctx, "id"), ctx.user.userId) ?? fail(STATUS.notFound, TRACE_NOT_FOUND);
}

function ingestAnthropic(ctx: AuthedContext): UnifiedTrace {
  return ingest(ctx.db, ctx.user.userId, ctx.user.apiKeyEnv, parseAnthropicLog(ctx.body as AnthropicRawLog));
}

function ingestOpenAI(ctx: AuthedContext): UnifiedTrace {
  return ingest(ctx.db, ctx.user.userId, ctx.user.apiKeyEnv, parseOpenAILog(ctx.body as OpenAIRawLog));
}

function ingestVercelAI(ctx: AuthedContext): UnifiedTrace {
  return ingest(ctx.db, ctx.user.userId, ctx.user.apiKeyEnv, parseVercelAILog(ctx.body as VercelAIRawLog));
}

/** Every other OpenAI-compatible provider - same parser, recorded under its own provider id */
function ingestOpenAICompatible(ctx: AuthedContext): UnifiedTrace {
  const requested = param(ctx, "provider");
  const provider = OPENAI_COMPATIBLE_PROVIDERS.find((p) => p === requested);
  if (!provider) return fail(STATUS.notFound, `Unknown provider "${requested}"`);
  return ingest(ctx.db, ctx.user.userId, ctx.user.apiKeyEnv, parseOpenAILog(ctx.body as OpenAIRawLog, { provider: provider satisfies OpenAICompatibleProvider }));
}

function patch(ctx: AuthedContext): UnifiedTrace {
  const starred = bodyOf(ctx)["starred"];
  if (typeof starred !== "boolean") fail(STATUS.badRequest, "starred must be a boolean");
  return setStarred(ctx.db, param(ctx, "id"), ctx.user.userId, starred) ?? fail(STATUS.notFound, TRACE_NOT_FOUND);
}

function replay(ctx: AuthedContext): UnifiedTrace {
  const original = requireTrace(ctx);
  const result = replayTrace(original, ctx.db.nowIso());
  if (!result.success) return fail(STATUS.unprocessable, result.error);
  return insertTrace(ctx.db, result.trace, ctx.user.userId, original.id);
}

function remove(ctx: AuthedContext): undefined {
  const deleted = deleteTraces(ctx.db, [param(ctx, "id")], ctx.user.userId);
  if (!deleted) fail(STATUS.notFound, TRACE_NOT_FOUND);
  return NO_CONTENT;
}

function removeMany(ctx: AuthedContext): { deletedCount: number } {
  const ids = bodyOf(ctx)["ids"];
  if (!Array.isArray(ids) || !ids.length) fail(STATUS.badRequest, "ids must be a non-empty array");
  return { deletedCount: deleteTraces(ctx.db, ids.map(String), ctx.user.userId) };
}

function getNotes(ctx: AuthedContext): NoteRecord[] {
  const trace = requireTrace(ctx);
  return listNotes(ctx.db, trace.id, ctx.user.userId);
}

function postNote(ctx: AuthedContext): NoteRecord {
  const trace = requireTrace(ctx);
  const raw = bodyOf(ctx)["body"];
  const body = typeof raw === "string" ? raw.trim() : "";
  if (!body) fail(STATUS.badRequest, "body is required");
  return addNote(ctx.db, trace.id, ctx.user.userId, body);
}

export const traceRoutes: Route[] = [
  { method: "GET", path: "/traces", handler: list },
  { method: "GET", path: "/traces/facets", handler: facets },
  { method: "GET", path: ONE_TRACE, handler: requireTrace },
  { method: "POST", path: "/traces/anthropic", handler: ingestAnthropic },
  { method: "POST", path: "/traces/openai", handler: ingestOpenAI },
  { method: "POST", path: "/traces/vercel-ai", handler: ingestVercelAI },
  { method: "POST", path: "/traces/:provider", handler: ingestOpenAICompatible },
  { method: "PATCH", path: ONE_TRACE, handler: patch },
  { method: "POST", path: `${ONE_TRACE}/replay`, handler: replay },
  { method: "DELETE", path: ONE_TRACE, handler: remove },
  { method: "DELETE", path: "/traces", handler: removeMany },
  { method: "GET", path: `${ONE_TRACE}/notes`, handler: getNotes },
  { method: "POST", path: `${ONE_TRACE}/notes`, handler: postNote },
];
