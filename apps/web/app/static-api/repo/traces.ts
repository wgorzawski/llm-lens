import type { TraceMetadata, TraceProvider, UnifiedTrace } from "@llm-lens/types";
import { extractMessageSnippet } from "@llm-lens/parsers";
import type { StaticDb } from "../db";
import type { NoteRecord, TraceRecord, TraceStatus } from "../records";
import { FTS_MATCH_LIMIT, LATENCY_FAST_MS, LATENCY_SLOW_MS, LATENCY_WARN_MS } from "../constants";
import { randomId } from "../lib/crypto";
import { phraseMatcher } from "./search";
import { visibleUserIds } from "./users";

// Port of the trace queries in apps/api/src/db/repository.ts

export type TraceSort = "recent" | "latency" | "cost" | "tokens";
export type LatencyBucket = "fast" | "med" | "slow" | "verySlow";

export const TRACE_SORTS: readonly TraceSort[] = ["recent", "latency", "cost", "tokens"];
export const TRACE_STATUSES: readonly TraceStatus[] = ["ok", "warn", "err"];
export const LATENCY_BUCKETS: readonly LatencyBucket[] = ["fast", "med", "slow", "verySlow"];

const MAX_PAGE_SIZE = 500;
const DEFAULT_PAGE_SIZE = 50;
const FACET_LIMIT = 100;
const HTTP_ERROR_MIN = 400;

export interface ListOptions {
  limit?: number;
  offset?: number;
  provider?: TraceProvider;
  model?: string;
  status?: TraceStatus;
  latency?: LatencyBucket;
  from?: string;
  to?: string;
  q?: string;
  sort?: TraceSort;
  name?: string;
  env?: string;
  sessionId?: string;
  includeRaw?: boolean;
  userId: string;
}

export interface ListResult {
  traces: UnifiedTrace[];
  total: number;
  limit: number;
  offset: number;
}

export interface TraceFacets {
  names: Array<{ name: string; count: number }>;
  envs: Array<{ env: string; count: number }>;
  models: Array<{ model: string; count: number }>;
}

export function deriveStatus(metadata: TraceMetadata): TraceStatus {
  if (metadata.error || (metadata.statusCode && metadata.statusCode >= HTTP_ERROR_MIN)) return "err";
  if ((metadata.durationMs ?? 0) >= LATENCY_WARN_MS) return "warn";
  return "ok";
}

/** The API's rowToTrace: `starred` is always present, `replayOf` only when set */
export function recordToTrace(row: TraceRecord, includeRaw = true): UnifiedTrace {
  return {
    id: row.id,
    timestamp: row.timestamp,
    messages: row.messages,
    usage: row.usage,
    metadata: row.metadata,
    raw: includeRaw ? row.raw : undefined,
    starred: row.starred,
    replayOf: row.replayOf ?? undefined,
  };
}

export function insertTrace(db: StaticDb, trace: UnifiedTrace, userId: string, replayOf?: string): UnifiedTrace {
  if (db.state.traces.some((t) => t.id === trace.id)) throw new Error("UNIQUE constraint failed: traces.id");
  db.insert("traces", {
    id: trace.id,
    userId,
    timestamp: trace.timestamp,
    provider: trace.metadata.provider,
    model: trace.metadata.model,
    status: deriveStatus(trace.metadata),
    starred: false,
    replayOf: replayOf ?? null,
    messages: trace.messages,
    usage: trace.usage,
    metadata: trace.metadata,
    raw: trace.raw,
    createdAt: db.now(),
  });
  return trace;
}

const LATENCY_TESTS = {
  fast: (ms: number): boolean => ms < LATENCY_FAST_MS,
  med: (ms: number): boolean => ms >= LATENCY_FAST_MS && ms < LATENCY_WARN_MS,
  slow: (ms: number): boolean => ms >= LATENCY_WARN_MS && ms < LATENCY_SLOW_MS,
  verySlow: (ms: number): boolean => ms >= LATENCY_SLOW_MS,
} as const satisfies Record<LatencyBucket, (ms: number) => boolean>;

/** SQL `json_extract(...) <op> n` is false for a missing value */
function latencyMatches(bucket: LatencyBucket, durationMs: number | undefined): boolean {
  return durationMs !== undefined && LATENCY_TESTS[bucket](durationMs);
}

function totalTokens(row: TraceRecord): number {
  return row.usage.inputTokens + row.usage.outputTokens;
}

/** Sort key per order; undefined sorts last, as NULL does in SQLite's DESC */
const SORT_KEYS = {
  recent: (row: TraceRecord): string | number | undefined => row.timestamp,
  latency: (row: TraceRecord): string | number | undefined => row.metadata.durationMs,
  cost: (row: TraceRecord): string | number | undefined => row.metadata.costUsd,
  tokens: (row: TraceRecord): string | number | undefined => totalTokens(row),
} as const satisfies Record<TraceSort, (row: TraceRecord) => string | number | undefined>;

function compareDesc(a: string | number | undefined, b: string | number | undefined): number {
  if (a === b) return 0;
  if (a === undefined) return 1;
  if (b === undefined) return -1;
  return a < b ? 1 : -1;
}

function searchColumns(row: TraceRecord): { model: string; snippet: string } {
  return {
    model: [row.metadata.model, row.metadata.name].filter(Boolean).join(" "),
    snippet: extractMessageSnippet(row.messages),
  };
}

/** Ids matching the full-text query, capped like the API's FTS lookup */
function searchIds(db: StaticDb, q: string): Set<string> {
  const matches = phraseMatcher(q);
  if (!matches) return new Set();
  return new Set(db.state.traces.filter((row) => matches(searchColumns(row))).slice(0, FTS_MATCH_LIMIT).map((row) => row.id));
}

function rowFilter(opts: ListOptions, scope: Set<string>, matchingIds: Set<string> | undefined): (row: TraceRecord) => boolean {
  return (row) =>
    scope.has(row.userId)
    && (!opts.provider || row.provider === opts.provider)
    && (!opts.model || row.model === opts.model)
    && (!opts.status || row.status === opts.status)
    && (!opts.latency || latencyMatches(opts.latency, row.metadata.durationMs))
    && (!opts.from || row.timestamp >= opts.from)
    && (!opts.to || row.timestamp <= opts.to)
    && (!matchingIds || matchingIds.has(row.id))
    && (!opts.name || row.metadata.name === opts.name)
    && (!opts.env || row.metadata.env === opts.env)
    && (!opts.sessionId || row.metadata.sessionId === opts.sessionId);
}

export function listTraces(db: StaticDb, opts: ListOptions): ListResult {
  const limit = Math.min(Math.max(opts.limit ?? DEFAULT_PAGE_SIZE, 1), MAX_PAGE_SIZE);
  const offset = opts.offset ?? 0;
  const matchingIds = opts.q ? searchIds(db, opts.q) : undefined;
  if (matchingIds && !matchingIds.size) return { traces: [], total: 0, limit, offset };

  const scope = new Set(visibleUserIds(db, opts.userId));
  const sortKey = SORT_KEYS[opts.sort ?? "recent"];
  const rows = db.state.traces
    .filter(rowFilter(opts, scope, matchingIds))
    .sort((a, b) => compareDesc(sortKey(a), sortKey(b)));
  return {
    traces: rows.slice(offset, offset + limit).map((row) => recordToTrace(row, opts.includeRaw === true)),
    total: rows.length,
    limit,
    offset,
  };
}

function scopedRows(db: StaticDb, userId: string): TraceRecord[] {
  const scope = new Set(visibleUserIds(db, userId));
  return db.state.traces.filter((row) => scope.has(row.userId));
}

/** `SELECT v, COUNT(*) ... GROUP BY v ORDER BY n DESC LIMIT 100` */
function facet(rows: TraceRecord[], pick: (row: TraceRecord) => string | undefined): Array<{ value: string; count: number }> {
  const counts = rows.reduce((acc, row) => {
    const value = pick(row);
    return value === undefined ? acc : acc.set(value, (acc.get(value) ?? 0) + 1);
  }, new Map<string, number>());
  return [...counts.entries()]
    .map(([value, count]) => ({ value, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, FACET_LIMIT);
}

export function listFacets(db: StaticDb, userId: string): TraceFacets {
  const rows = scopedRows(db, userId);
  return {
    names: facet(rows, (row) => row.metadata.name).map((f) => ({ name: f.value, count: f.count })),
    envs: facet(rows, (row) => row.metadata.env).map((f) => ({ env: f.value, count: f.count })),
    models: facet(rows, (row) => row.model).map((f) => ({ model: f.value, count: f.count })),
  };
}

export function findTraceRecord(db: StaticDb, id: string, userId: string): TraceRecord | null {
  const scope = visibleUserIds(db, userId);
  return db.state.traces.find((row) => row.id === id && scope.includes(row.userId)) ?? null;
}

export function getTrace(db: StaticDb, id: string, userId: string): UnifiedTrace | null {
  const row = findTraceRecord(db, id, userId);
  return row ? recordToTrace(row) : null;
}

export function setStarred(db: StaticDb, id: string, userId: string, starred: boolean): UnifiedTrace | null {
  const scope = visibleUserIds(db, userId);
  db.update("traces", (row) => row.id === id && scope.includes(row.userId), { starred });
  return getTrace(db, id, userId);
}

function deleteNotesOf(db: StaticDb, traceIds: Set<string>): void {
  if (traceIds.size) db.remove("notes", (note) => traceIds.has(note.traceId));
}

export function deleteTraces(db: StaticDb, ids: string[], userId: string): number {
  const scope = new Set(visibleUserIds(db, userId));
  const wanted = new Set(ids);
  const removed = db.remove("traces", (row) => scope.has(row.userId) && wanted.has(row.id));
  deleteNotesOf(db, new Set(removed.map((row) => row.id)));
  return removed.length;
}

export function deleteTracesOfUsers(db: StaticDb, userIds: string[]): number {
  const owners = new Set(userIds);
  const removed = db.remove("traces", (row) => owners.has(row.userId));
  deleteNotesOf(db, new Set(removed.map((row) => row.id)));
  return removed.length;
}

/** Every trace the user's organization owns ("Wipe all traces", deleting the org) */
export function deleteAllOrgTraces(db: StaticDb, userId: string): number {
  return deleteTracesOfUsers(db, visibleUserIds(db, userId));
}

/** All traces the user can see, newest first, with their raw logs (the JSONL export) */
export function allTraces(db: StaticDb, userId: string): UnifiedTrace[] {
  return scopedRows(db, userId)
    .sort((a, b) => compareDesc(a.timestamp, b.timestamp))
    .map((row) => recordToTrace(row));
}

export function listNotes(db: StaticDb, traceId: string, userId: string): NoteRecord[] {
  const scope = new Set(visibleUserIds(db, userId));
  return db.state.notes
    .filter((note) => note.traceId === traceId && scope.has(note.userId))
    .sort((a, b) => b.createdAt - a.createdAt);
}

export function addNote(db: StaticDb, traceId: string, userId: string, body: string): NoteRecord {
  return db.insert("notes", { id: randomId(), traceId, userId, body, createdAt: db.now() });
}
