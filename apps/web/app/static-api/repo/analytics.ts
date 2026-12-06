import type { StaticDb } from "../db";
import { HOUR_MS, MINUTE_MS } from "../constants";
import { bucketIndex, bucketLabel, rangeConfig } from "./time-buckets";
import { randomId } from "../lib/crypto";

// Port of apps/api/src/db/analytics.repository.ts

const LIVE_WINDOW_MS = MINUTE_MS;

export interface AnalyticsStats {
  totalViews: number;
  uniqueVisitors: number;
  live: number;
  series: { labels: string[]; views: number[] };
}

export function recordPageview(db: StaticDb, path: string, visitorId: string, sessionId: string): void {
  db.insert("pageviews", { id: randomId(), path, visitorId, sessionId, createdAt: db.now() });
}

export function touchPing(db: StaticDb, sessionId: string, path: string): void {
  const changed = db.update("pings", (p) => p.sessionId === sessionId, { path, lastSeenAt: db.now() });
  if (!changed) db.insert("pings", { sessionId, path, lastSeenAt: db.now() });
}

export function getStats(db: StaticDb, range: string): AnalyticsStats {
  const cfg = rangeConfig(range);
  const now = db.now();
  const since = now - cfg.hours * HOUR_MS;
  const views = db.state.pageviews.filter((v) => v.createdAt > since);
  const bucketStart = now - cfg.buckets * cfg.bucketHours * HOUR_MS;
  const indexes = views.map((v) => bucketIndex(cfg, bucketStart, v.createdAt));
  return {
    totalViews: views.length,
    uniqueVisitors: new Set(views.map((v) => v.visitorId)).size,
    live: db.state.pings.filter((p) => p.lastSeenAt > now - LIVE_WINDOW_MS).length,
    series: {
      labels: Array.from({ length: cfg.buckets }, (_, i) => bucketLabel(cfg, bucketStart + i * cfg.bucketHours * HOUR_MS)),
      views: Array.from({ length: cfg.buckets }, (_, i) => indexes.filter((idx) => idx === i).length),
    },
  };
}
