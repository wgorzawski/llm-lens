import { eq, gte, lte, desc, count, and, inArray, sql, getTableColumns, type SQL } from "drizzle-orm";
import { db, traces, traceNotes, client } from "./index";
import { visibleUserIds, userIdIn } from "./scope";
import { HOUR_MS, bucketLabel, rangeConfig } from "./time-buckets";
import { percentile } from "../stats";
import { providerLabel } from "@llm-lens/types";
import type { UnifiedTrace, TraceProvider } from "@llm-lens/types";
import { extractMessageSnippet } from "@llm-lens/parsers";
import { LATENCY_WARN_MS, LATENCY_SLOW_MS, FTS_MATCH_LIMIT, EXPORT_PAGE_SIZE } from "../constants";

export type TraceSort = "recent" | "latency" | "cost" | "tokens";
export type TraceStatus = "ok" | "warn" | "err";
export type LatencyBucket = "fast" | "med" | "slow" | "verySlow";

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
  /** The raw provider log is big (it repeats the whole prompt) and list views don't need it */
  includeRaw?: boolean;
  userId: string;
}

function ftsEscape(q: string): string {
  return `"${q.replace(/"/g, '""')}"*`;
}

function sortOrder(sort: TraceSort | undefined): SQL[] {
  // id breaks ties, so equal keys keep a stable page-to-page order (#103).
  switch (sort) {
    case "latency": return [desc(sql`json_extract(${traces.metadata}, '$.durationMs')`), desc(traces.id)];
    case "cost": return [desc(sql`json_extract(${traces.metadata}, '$.costUsd')`), desc(traces.id)];
    case "tokens": return [desc(sql`json_extract(${traces.usage}, '$.inputTokens') + json_extract(${traces.usage}, '$.outputTokens')`), desc(traces.id)];
    default: return [desc(traces.timestamp), desc(traces.id)];
  }
}

function deriveStatus(metadata: UnifiedTrace["metadata"]): TraceStatus {
  if (metadata.error || (metadata.statusCode && metadata.statusCode >= 400)) return "err";
  if ((metadata.durationMs ?? 0) >= LATENCY_WARN_MS) return "warn";
  return "ok";
}

const durationExpr = sql`json_extract(${traces.metadata}, '$.durationMs')`;

function latencyCondition(bucket: LatencyBucket | undefined) {
  switch (bucket) {
    case "fast":     return sql`${durationExpr} < 500`;
    case "med":      return sql`${durationExpr} >= 500 AND ${durationExpr} < ${LATENCY_WARN_MS}`;
    case "slow":     return sql`${durationExpr} >= ${LATENCY_WARN_MS} AND ${durationExpr} < ${LATENCY_SLOW_MS}`;
    case "verySlow": return sql`${durationExpr} >= ${LATENCY_SLOW_MS}`;
    default:         return undefined;
  }
}

export interface ListResult {
  traces: UnifiedTrace[];
  total: number;
  limit: number;
  offset: number;
}

const listColumns = Object.fromEntries(
  Object.entries(getTableColumns(traces)).filter(([key]) => key !== "raw")
) as Omit<ReturnType<typeof getTableColumns<typeof traces>>, "raw">;

function rowToTrace(row: typeof traces.$inferSelect): UnifiedTrace {
  return {
    id: row.id,
    timestamp: row.timestamp,
    messages: JSON.parse(row.messages),
    usage: JSON.parse(row.usage),
    metadata: JSON.parse(row.metadata),
    raw: row.raw ? JSON.parse(row.raw) : undefined,
    starred: row.starred,
    replayOf: row.replayOf ?? undefined,
  };
}

export async function insertTrace(
  trace: UnifiedTrace,
  userId: string,
  replayOf?: string
): Promise<UnifiedTrace> {
  await db.transaction(async (tx) => {
    await tx.insert(traces).values({
    id: trace.id,
    userId,
    timestamp: trace.timestamp,
    provider: trace.metadata.provider,
    model: trace.metadata.model,
    status: deriveStatus(trace.metadata),
    replayOf: replayOf ?? null,
    messages: JSON.stringify(trace.messages),
    usage: JSON.stringify(trace.usage),
    metadata: JSON.stringify(trace.metadata),
    raw: trace.raw !== undefined ? JSON.stringify(trace.raw) : null,
    });
    // the trace name rides along in the model column so search finds "recipe.generate" too
    const searchable = [trace.metadata.model, trace.metadata.name].filter(Boolean).join(" ");
    await tx.run(
      sql`INSERT INTO traces_fts (id, model, snippet) VALUES (${trace.id}, ${searchable}, ${extractMessageSnippet(trace.messages)})`
    );
  });
  return trace;
}

export async function listTraces(opts: ListOptions): Promise<ListResult> {
  const limit = Math.min(Math.max(opts.limit ?? 50, 1), 500);
  const offset = opts.offset ?? 0;

  const scopeIds = await visibleUserIds(opts.userId);

  let matchingIds: string[] | undefined;
  if (opts.q) {
    // Join with traces so the user scope applies before the cap - on a shared
    // instance, other users' matches could otherwise crowd out the caller's -
    // and order by rank so the cap keeps the best matches (#103).
    const placeholders = scopeIds.map(() => "?").join(", ");
    const ftsRows = await client.execute({
      sql: `SELECT traces_fts.id
            FROM traces_fts
            JOIN traces ON traces.id = traces_fts.id
            WHERE traces_fts MATCH ? AND traces.user_id IN (${placeholders})
            ORDER BY rank
            LIMIT ${FTS_MATCH_LIMIT}`,
      args: [ftsEscape(opts.q), ...scopeIds],
    });
    matchingIds = ftsRows.rows.map((r) => r["id"] as string);
    if (matchingIds.length === 0) return { traces: [], total: 0, limit, offset };
  }
  const where = and(
    inArray(traces.userId, scopeIds),
    opts.provider ? eq(traces.provider, opts.provider) : undefined,
    opts.model ? eq(traces.model, opts.model) : undefined,
    opts.status ? eq(traces.status, opts.status) : undefined,
    latencyCondition(opts.latency),
    opts.from ? gte(traces.timestamp, opts.from) : undefined,
    opts.to ? lte(traces.timestamp, opts.to) : undefined,
    matchingIds ? inArray(traces.id, matchingIds) : undefined,
    opts.name ? sql`json_extract(${traces.metadata}, '$.name') = ${opts.name}` : undefined,
    opts.env ? sql`json_extract(${traces.metadata}, '$.env') = ${opts.env}` : undefined,
    opts.sessionId ? sql`json_extract(${traces.metadata}, '$.sessionId') = ${opts.sessionId}` : undefined,
  );

  const [rows, [{ value: total }]] = await Promise.all([
    opts.includeRaw
      ? db.select().from(traces).where(where).orderBy(...sortOrder(opts.sort)).limit(limit).offset(offset)
      : db.select({ ...listColumns, raw: sql<string | null>`NULL` }).from(traces).where(where).orderBy(...sortOrder(opts.sort)).limit(limit).offset(offset),
    db.select({ value: count() }).from(traces).where(where),
  ]);

  return { traces: rows.map(rowToTrace), total, limit, offset };
}

export interface TraceFacets {
  names: Array<{ name: string; count: number }>;
  envs: Array<{ env: string; count: number }>;
  models: Array<{ model: string; count: number }>;
}

export async function listFacets(userId: string): Promise<TraceFacets> {
  const scope = userIdIn(await visibleUserIds(userId));
  const facet = async (expr: string) => {
    const res = await client.execute({
      sql: `SELECT ${expr} AS v, COUNT(*) AS n FROM traces WHERE ${scope.sql} AND ${expr} IS NOT NULL GROUP BY v ORDER BY n DESC LIMIT 100`,
      args: scope.args,
    });
    return res.rows.map((r) => ({ value: String(r["v"]), count: Number(r["n"]) }));
  };
  const [names, envs, models] = await Promise.all([
    facet("json_extract(metadata, '$.name')"),
    facet("json_extract(metadata, '$.env')"),
    facet("model"),
  ]);
  return {
    names: names.map((f) => ({ name: f.value, count: f.count })),
    envs: envs.map((f) => ({ env: f.value, count: f.count })),
    models: models.map((f) => ({ model: f.value, count: f.count })),
  };
}

export async function getTrace(id: string, userId: string): Promise<UnifiedTrace | null> {
  const rows = await db
    .select()
    .from(traces)
    .where(and(eq(traces.id, id), inArray(traces.userId, await visibleUserIds(userId))))
    .limit(1);
  return rows[0] ? rowToTrace(rows[0]) : null;
}

export async function setStarred(id: string, userId: string, starred: boolean): Promise<UnifiedTrace | null> {
  await db
    .update(traces)
    .set({ starred })
    .where(and(eq(traces.id, id), inArray(traces.userId, await visibleUserIds(userId))));
  return getTrace(id, userId);
}

export type DbTx = Parameters<Parameters<typeof db.transaction>[0]>[0];

// SQLite caps bound parameters per statement, so big bulk deletes go in slices
const DELETE_CHUNK = 500;

async function deleteTraceSideRows(tx: DbTx, ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  const idList = sql.join(ids.map((id) => sql`${id}`), sql`, `);
  await tx.run(sql`DELETE FROM traces_fts WHERE id IN (${idList})`);
  await tx.run(sql`DELETE FROM trace_notes WHERE trace_id IN (${idList})`);
}

export async function deleteTrace(id: string, userId: string): Promise<boolean> {
  const deleted = await deleteTraces([id], userId);
  return deleted > 0;
}

export async function deleteTraces(ids: string[], userId: string): Promise<number> {
  if (ids.length === 0) return 0;
  const scopeIds = await visibleUserIds(userId);
  let deleted = 0;
  for (let i = 0; i < ids.length; i += DELETE_CHUNK) {
    const chunk = ids.slice(i, i + DELETE_CHUNK);
    deleted += await db.transaction(async (tx) => {
      // only ids that were actually removed from the caller's scope get their FTS rows and notes cleaned up
      const removed = await tx
        .delete(traces)
        .where(and(inArray(traces.userId, scopeIds), inArray(traces.id, chunk)))
        .returning({ id: traces.id });
      await deleteTraceSideRows(tx, removed.map((r) => r.id));
      return removed.length;
    });
  }
  return deleted;
}

export async function deleteAllUserTraces(userId: string): Promise<number> {
  return deleteTracesOfUsers([userId]);
}

/** Every trace the user's organization owns ("Wipe all traces", deleting the org) */
export async function deleteAllOrgTraces(userId: string): Promise<number> {
  return deleteTracesOfUsers(await visibleUserIds(userId));
}

async function deleteTracesOfUsers(userIds: string[]): Promise<number> {
  return db.transaction((tx) => deleteTracesOfUsersTx(tx, userIds));
}

/** Same as deleteTracesOfUsers, inside a caller's transaction */
export async function deleteTracesOfUsersTx(tx: DbTx, userIds: string[]): Promise<number> {
  if (userIds.length === 0) return 0;
  const result = await tx.delete(traces).where(inArray(traces.userId, userIds));
  const deleted = result.rowsAffected ?? 0;
  if (deleted > 0) {
    // one statement instead of one per trace
    await tx.run(sql`DELETE FROM traces_fts WHERE id NOT IN (SELECT id FROM traces)`);
    await tx.run(sql`DELETE FROM trace_notes WHERE trace_id NOT IN (SELECT id FROM traces)`);
  }
  return deleted;
}

export async function* iterateAllTraces(userId: string): AsyncGenerator<UnifiedTrace> {
  const scopeIds = await visibleUserIds(userId);
  const pageSize = EXPORT_PAGE_SIZE;
  // Keyset paging on (timestamp, id): OFFSET paging ordered by timestamp alone
  // repeats or skips rows when traces arrive mid-export or share a timestamp (#103).
  let cursor: { timestamp: string; id: string } | null = null;
  for (;;) {
    const rows: (typeof traces.$inferSelect)[] = await db
      .select()
      .from(traces)
      .where(
        and(
          inArray(traces.userId, scopeIds),
          cursor
            ? sql`(${traces.timestamp} < ${cursor.timestamp} OR (${traces.timestamp} = ${cursor.timestamp} AND ${traces.id} < ${cursor.id}))`
            : undefined
        )
      )
      .orderBy(desc(traces.timestamp), desc(traces.id))
      .limit(pageSize);
    if (rows.length === 0) return;
    for (const row of rows) yield rowToTrace(row);
    const last = rows[rows.length - 1];
    cursor = { timestamp: last.timestamp, id: last.id };
    if (rows.length < pageSize) return;
  }
}

export interface DailyUsage {
  day: string;
  traceCount: number;
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
}

export async function usageByDay(userId: string): Promise<DailyUsage[]> {
  const scope = userIdIn(await visibleUserIds(userId));
  const result = await client.execute({
    sql: `
      SELECT
        substr(timestamp, 1, 10) AS day,
        COUNT(*) AS trace_count,
        SUM(json_extract(usage, '$.inputTokens')) AS input_tokens,
        SUM(json_extract(usage, '$.outputTokens')) AS output_tokens,
        SUM(COALESCE(json_extract(metadata, '$.costUsd'), 0)) AS cost_usd
      FROM traces
      WHERE ${scope.sql}
      GROUP BY day
      ORDER BY day ASC
    `,
    args: scope.args,
  });
  return result.rows.map((r) => ({
    day: r["day"] as string,
    traceCount: Number(r["trace_count"]),
    inputTokens: Number(r["input_tokens"] ?? 0),
    outputTokens: Number(r["output_tokens"] ?? 0),
    costUsd: Number(r["cost_usd"] ?? 0),
  }));
}

export interface DashboardV2 {
  series: {
    labels: string[];
    cost: number[];
    reqs: number[];
    p50: number[];
    p95: number[];
    p99: number[];
    errs: number[];
    /** Requests per provider in each bucket */
    split: Array<Record<string, number>>;
  };
  kpis: {
    spend: number; spendDelta: number; spendSpark: number[];
    requests: number; requestsDelta: number; requestsSpark: number[];
    p50: number; p50Delta: number;
    p95: number; p95Delta: number; latencySpark: number[];
    errorRate: number; errorSpark: number[];
    cacheHit: number; cacheSpark: number[];
  };
  providers: Array<{ id: string; label: string; requests: number; cost: number; avgLat: number; errRate: number }>;
  models: Array<{ model: string; provider: string; requests: number; tokensK: number; p95: number; cost: number }>;
  daily: DailyUsage[];
  totals: { traceCount: number; inputTokens: number; outputTokens: number; costUsd: number; avgDurationMs: number };
}

export async function getDashboardV2(userId: string, range = "24h"): Promise<DashboardV2> {
  const scope = userIdIn(await visibleUserIds(userId));
  const now = new Date();
  const cfg = rangeConfig(range);
  const bucketMs = cfg.bucketHours * HOUR_MS;
  const sinceMs = now.getTime() - cfg.hours * HOUR_MS;
  const prevSinceMs = sinceMs - cfg.hours * HOUR_MS;

  const raw = await client.execute({
    sql: `
      SELECT timestamp, provider, model, status,
        COALESCE(json_extract(metadata, '$.durationMs'), 0) AS dur,
        COALESCE(json_extract(metadata, '$.costUsd'), 0) AS cost,
        COALESCE(json_extract(usage, '$.inputTokens'), 0) AS inp,
        COALESCE(json_extract(usage, '$.cacheReadTokens'), 0) AS cache
      FROM traces
      WHERE ${scope.sql} AND timestamp >= ?
      ORDER BY timestamp ASC
    `,
    args: [...scope.args, new Date(prevSinceMs).toISOString()],
  });

  type R = { timestamp: string; provider: string; model: string; status: string; dur: number; cost: number; inp: number; cache: number };
  const rows: R[] = raw.rows.map((r) => ({
    timestamp: r["timestamp"] as string,
    provider: r["provider"] as string,
    model: r["model"] as string,
    status: r["status"] as string,
    dur: Number(r["dur"]),
    cost: Number(r["cost"]),
    inp: Number(r["inp"]),
    cache: Number(r["cache"]),
  }));

  const curr = rows.filter((r) => new Date(r.timestamp).getTime() >= sinceMs);
  const prev = rows.filter((r) => new Date(r.timestamp).getTime() < sinceMs);

  const bucketStart = now.getTime() - cfg.buckets * bucketMs;

  type Bucket = { label: string; cost: number; reqs: number; errs: number; durs: number[]; inp: number; cache: number; split: Record<string, number> };
  const buckets: Bucket[] = Array.from({ length: cfg.buckets }, (_, i) => ({
    label: bucketLabel(cfg, bucketStart + i * bucketMs), cost: 0, reqs: 0, errs: 0, durs: [], inp: 0, cache: 0,
    split: {},
  }));

  for (const r of curr) {
    const idx = Math.min(cfg.buckets - 1, Math.floor((new Date(r.timestamp).getTime() - bucketStart) / bucketMs));
    if (idx < 0) continue;
    const b = buckets[idx];
    b.reqs++; b.cost += r.cost; b.inp += r.inp; b.cache += r.cache;
    if (r.status === "err") b.errs++;
    if (r.dur > 0) b.durs.push(r.dur);
    b.split[r.provider] = (b.split[r.provider] ?? 0) + 1;
  }

  const agg = (rs: R[]) => {
    const durs = rs.map((r) => r.dur).filter((d) => d > 0);
    const inp = rs.reduce((s, r) => s + r.inp, 0);
    const cache = rs.reduce((s, r) => s + r.cache, 0);
    return {
      spend: rs.reduce((s, r) => s + r.cost, 0),
      requests: rs.length,
      p50: percentile(durs, 50), p95: percentile(durs, 95),
      errs: rs.filter((r) => r.status === "err").length,
      cacheHit: inp > 0 ? (cache / inp) * 100 : 0,
    };
  };
  const d = (c: number, p: number) => (p === 0 ? 0 : ((c - p) / p) * 100);
  const c = agg(curr), p = agg(prev);

  const provMap = new Map<string, { req: number; cost: number; errs: number; durs: number[] }>();
  for (const r of curr) {
    const v = provMap.get(r.provider) ?? { req: 0, cost: 0, errs: 0, durs: [] };
    v.req++; v.cost += r.cost;
    if (r.status === "err") v.errs++;
    if (r.dur > 0) v.durs.push(r.dur);
    provMap.set(r.provider, v);
  }

  const providers = [...provMap.entries()].map(([id, v]) => ({
    id, label: providerLabel(id),
    requests: v.req, cost: v.cost,
    avgLat: percentile(v.durs, 50),
    errRate: v.req > 0 ? (v.errs / v.req) * 100 : 0,
  })).sort((a, b) => b.cost - a.cost);

  const modelMap = new Map<string, { provider: string; req: number; cost: number; durs: number[]; tok: number }>();
  for (const r of curr) {
    const v = modelMap.get(r.model) ?? { provider: r.provider, req: 0, cost: 0, durs: [], tok: 0 };
    v.req++; v.cost += r.cost; v.tok += r.inp;
    if (r.dur > 0) v.durs.push(r.dur);
    modelMap.set(r.model, v);
  }
  const models = [...modelMap.entries()].map(([model, v]) => ({
    model, provider: v.provider, requests: v.req,
    tokensK: Math.round(v.tok / 100) / 10,
    p95: percentile(v.durs, 95), cost: v.cost,
  })).sort((a, b) => b.cost - a.cost);

  const daily = await usageByDay(userId);
  const totals = { ...daily.reduce(
    (acc, x) => ({ traceCount: acc.traceCount + x.traceCount, inputTokens: acc.inputTokens + x.inputTokens, outputTokens: acc.outputTokens + x.outputTokens, costUsd: acc.costUsd + x.costUsd, avgDurationMs: 0 }),
    { traceCount: 0, inputTokens: 0, outputTokens: 0, costUsd: 0, avgDurationMs: 0 },
  ) };
  const durRow = await client.execute({ sql: `SELECT AVG(json_extract(metadata, '$.durationMs')) AS m FROM traces WHERE ${scope.sql}`, args: scope.args });
  totals.avgDurationMs = Math.round(Number(durRow.rows[0]?.["m"] ?? 0));

  return {
    series: {
      labels: buckets.map((b) => b.label),
      cost: buckets.map((b) => b.cost),
      reqs: buckets.map((b) => b.reqs),
      p50: buckets.map((b) => percentile(b.durs, 50)),
      p95: buckets.map((b) => percentile(b.durs, 95)),
      p99: buckets.map((b) => percentile(b.durs, 99)),
      errs: buckets.map((b) => b.errs),
      split: buckets.map((b) => b.split),
    },
    kpis: {
      spend: c.spend, spendDelta: d(c.spend, p.spend), spendSpark: buckets.map((b) => b.cost),
      requests: c.requests, requestsDelta: d(c.requests, p.requests), requestsSpark: buckets.map((b) => b.reqs),
      p50: c.p50, p50Delta: d(c.p50, p.p50),
      p95: c.p95, p95Delta: d(c.p95, p.p95), latencySpark: buckets.map((b) => percentile(b.durs, 50)),
      errorRate: c.requests > 0 ? (c.errs / c.requests) * 100 : 0,
      errorSpark: buckets.map((b) => b.errs),
      cacheHit: c.cacheHit, cacheSpark: buckets.map((b) => b.inp > 0 ? (b.cache / b.inp) * 100 : 0),
    },
    providers, models, daily, totals,
  };
}

export async function listNotes(traceId: string, userId: string) {
  return db
    .select()
    .from(traceNotes)
    .where(and(eq(traceNotes.traceId, traceId), inArray(traceNotes.userId, await visibleUserIds(userId))))
    .orderBy(desc(traceNotes.createdAt));
}

export async function addNote(traceId: string, userId: string, body: string) {
  const note = {
    id: crypto.randomUUID(),
    traceId,
    userId,
    body,
    createdAt: Date.now(),
  };
  await db.insert(traceNotes).values(note);
  return note;
}
