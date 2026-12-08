import { providerLabel } from "@llm-lens/types";
import type { StaticDb } from "../db";
import type { TraceRecord } from "../records";
import { HOUR_MS } from "../constants";
import { visibleUserIds } from "./users";
import { bucketIndex, bucketLabel, rangeConfig } from "./time-buckets";

// Port of usageByDay and getDashboardV2 from apps/api/src/db/repository.ts

const PERCENT = 100;
const P50 = 50;
const P95 = 95;
const P99 = 99;
/** Compare-vs-prior deltas are clamped to this magnitude, like MAX_DELTA_PCT in apps/api/src/stats.ts */
export const MAX_DELTA_PCT = 999;
/** tokensK is rounded to one decimal: Math.round(tokens / 100) / 10 */
const TOKENS_PER_TENTH_K = 100;
const TENTHS_PER_K = 10;
const ISO_DAY_LENGTH = 10;

export interface DailyUsage {
  day: string;
  traceCount: number;
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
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
    split: Array<Record<string, number>>;
  };
  kpis: {
    spend: number; spendDelta: number | null; spendSpark: number[];
    requests: number; requestsDelta: number | null; requestsSpark: number[];
    p50: number; p50Delta: number | null;
    p95: number; p95Delta: number | null; latencySpark: number[];
    errorRate: number; errorSpark: number[];
    cacheHit: number; cacheSpark: number[];
  };
  providers: Array<{ id: string; label: string; requests: number; cost: number; avgLat: number; errRate: number }>;
  models: Array<{ model: string; provider: string; requests: number; tokensK: number; p95: number; cost: number }>;
  daily: DailyUsage[];
  totals: { traceCount: number; inputTokens: number; outputTokens: number; costUsd: number; avgDurationMs: number };
}

/** Nearest-rank percentile (p in 0-100); 0 for an empty list - apps/api/src/stats.ts */
export function percentile(values: number[], p: number): number {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.max(0, Math.ceil((sorted.length * p) / PERCENT) - 1)] ?? 0;
}

/** One trace reduced to the numbers the dashboard aggregates (COALESCE(..., 0) in the API) */
interface Point {
  ms: number;
  provider: string;
  model: string;
  isErr: boolean;
  dur: number;
  cost: number;
  inp: number;
  cache: number;
}

function toPoint(row: TraceRecord): Point {
  return {
    ms: new Date(row.timestamp).getTime(),
    provider: row.provider,
    model: row.model,
    isErr: row.status === "err",
    dur: row.metadata.durationMs ?? 0,
    cost: row.metadata.costUsd ?? 0,
    inp: row.usage.inputTokens ?? 0,
    cache: row.usage.cacheReadTokens ?? 0,
  };
}

function sum(values: number[]): number {
  return values.reduce((acc, v) => acc + v, 0);
}

function positiveDurations(points: Point[]): number[] {
  return points.map((p) => p.dur).filter((d) => d > 0);
}

function errorCount(points: Point[]): number {
  return points.filter((p) => p.isErr).length;
}

function cacheRate(points: Point[]): number {
  const inp = sum(points.map((p) => p.inp));
  return inp > 0 ? (sum(points.map((p) => p.cache)) / inp) * PERCENT : 0;
}

function groupBy<TKey>(points: Point[], key: (p: Point) => TKey): Map<TKey, Point[]> {
  return points.reduce((acc, p) => acc.set(key(p), [...(acc.get(key(p)) ?? []), p]), new Map<TKey, Point[]>());
}

function scopedRecords(db: StaticDb, userId: string): TraceRecord[] {
  const scope = new Set(visibleUserIds(db, userId));
  return db.state.traces.filter((row) => scope.has(row.userId));
}

export function usageByDay(db: StaticDb, userId: string): DailyUsage[] {
  const byDay = scopedRecords(db, userId).reduce((acc, row) => {
    const day = row.timestamp.slice(0, ISO_DAY_LENGTH);
    const prev = acc.get(day) ?? { day, traceCount: 0, inputTokens: 0, outputTokens: 0, costUsd: 0 };
    return acc.set(day, {
      day,
      traceCount: prev.traceCount + 1,
      inputTokens: prev.inputTokens + (row.usage.inputTokens ?? 0),
      outputTokens: prev.outputTokens + (row.usage.outputTokens ?? 0),
      costUsd: prev.costUsd + (row.metadata.costUsd ?? 0),
    });
  }, new Map<string, DailyUsage>());
  return [...byDay.values()].sort((a, b) => a.day.localeCompare(b.day));
}

function aggregate(points: Point[]): { spend: number; requests: number; p50: number; p95: number; errs: number; cacheHit: number } {
  const durs = positiveDurations(points);
  return {
    spend: sum(points.map((p) => p.cost)),
    requests: points.length,
    p50: percentile(durs, P50),
    p95: percentile(durs, P95),
    errs: errorCount(points),
    cacheHit: cacheRate(points),
  };
}

/**
 * Percentage change for the demo's dashboard KPIs. Mirrors `deltaPct` in
 * apps/api/src/stats.ts: `null` when the prior period is empty (the UI shows
 * "new" / an em dash) and the ratio clamped to +/-MAX_DELTA_PCT.
 */
export function delta(current: number, previous: number): number | null {
  if (previous === 0) return null;
  const pct = ((current - previous) / previous) * PERCENT;
  return Math.max(-MAX_DELTA_PCT, Math.min(pct, MAX_DELTA_PCT));
}

function providerRows(points: Point[]): DashboardV2["providers"] {
  return [...groupBy(points, (p) => p.provider).entries()]
    .map(([id, ps]) => ({
      id,
      label: providerLabel(id),
      requests: ps.length,
      cost: sum(ps.map((p) => p.cost)),
      avgLat: percentile(positiveDurations(ps), P50),
      errRate: ps.length ? (errorCount(ps) / ps.length) * PERCENT : 0,
    }))
    .sort((a, b) => b.cost - a.cost);
}

function modelRows(points: Point[]): DashboardV2["models"] {
  return [...groupBy(points, (p) => p.model).entries()]
    .map(([model, ps]) => ({
      model,
      provider: ps[0]?.provider ?? "",
      requests: ps.length,
      tokensK: Math.round(sum(ps.map((p) => p.inp)) / TOKENS_PER_TENTH_K) / TENTHS_PER_K,
      p95: percentile(positiveDurations(ps), P95),
      cost: sum(ps.map((p) => p.cost)),
    }))
    .sort((a, b) => b.cost - a.cost);
}

function totalsOf(db: StaticDb, userId: string, daily: DailyUsage[]): DashboardV2["totals"] {
  // AVG() skips NULLs: only traces that have a duration count
  const durations = scopedRecords(db, userId)
    .map((row) => row.metadata.durationMs)
    .filter((d): d is number => typeof d === "number");
  return {
    traceCount: sum(daily.map((d) => d.traceCount)),
    inputTokens: sum(daily.map((d) => d.inputTokens)),
    outputTokens: sum(daily.map((d) => d.outputTokens)),
    costUsd: sum(daily.map((d) => d.costUsd)),
    avgDurationMs: durations.length ? Math.round(sum(durations) / durations.length) : 0,
  };
}

export function getDashboardV2(db: StaticDb, userId: string, range = "24h"): DashboardV2 {
  const nowMs = db.now();
  const cfg = rangeConfig(range);
  const bucketMs = cfg.bucketHours * HOUR_MS;
  const sinceMs = nowMs - cfg.hours * HOUR_MS;
  const prevSinceIso = new Date(sinceMs - cfg.hours * HOUR_MS).toISOString();

  const points = scopedRecords(db, userId)
    .filter((row) => row.timestamp >= prevSinceIso)
    .map(toPoint)
    .sort((a, b) => a.ms - b.ms);
  const curr = points.filter((p) => p.ms >= sinceMs);
  const prev = points.filter((p) => p.ms < sinceMs);

  const bucketStart = nowMs - cfg.buckets * bucketMs;
  const perBucket = groupBy(curr, (p) => bucketIndex(cfg, bucketStart, p.ms));
  const buckets = Array.from({ length: cfg.buckets }, (_, i) => perBucket.get(i) ?? []);
  const splitOf = (ps: Point[]): Record<string, number> => Object.fromEntries([...groupBy(ps, (p) => p.provider).entries()].map(([id, g]) => [id, g.length]));

  const c = aggregate(curr);
  const p = aggregate(prev);
  const costs = buckets.map((b) => sum(b.map((x) => x.cost)));
  const reqs = buckets.map((b) => b.length);
  const errs = buckets.map(errorCount);
  const p50s = buckets.map((b) => percentile(positiveDurations(b), P50));
  const daily = usageByDay(db, userId);

  return {
    series: {
      labels: buckets.map((_, i) => bucketLabel(cfg, bucketStart + i * bucketMs)),
      cost: costs,
      reqs,
      p50: p50s,
      p95: buckets.map((b) => percentile(positiveDurations(b), P95)),
      p99: buckets.map((b) => percentile(positiveDurations(b), P99)),
      errs,
      split: buckets.map(splitOf),
    },
    kpis: {
      spend: c.spend, spendDelta: delta(c.spend, p.spend), spendSpark: costs,
      requests: c.requests, requestsDelta: delta(c.requests, p.requests), requestsSpark: reqs,
      p50: c.p50, p50Delta: delta(c.p50, p.p50),
      p95: c.p95, p95Delta: delta(c.p95, p.p95), latencySpark: p50s,
      errorRate: c.requests > 0 ? (c.errs / c.requests) * PERCENT : 0,
      errorSpark: errs,
      cacheHit: c.cacheHit, cacheSpark: buckets.map(cacheRate),
    },
    providers: providerRows(curr),
    models: modelRows(curr),
    daily,
    totals: totalsOf(db, userId, daily),
  };
}
