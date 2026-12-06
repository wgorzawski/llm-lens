import { HOUR_MS } from "../constants";

// Port of apps/api/src/db/time-buckets.ts

export interface RangeConfig {
  hours: number;
  buckets: number;
  bucketHours: number;
}

/** The 1h view has 5-minute buckets */
const FIVE_MINUTE_BUCKETS = 12;

const RANGES = {
  "1h": { hours: 1, buckets: FIVE_MINUTE_BUCKETS, bucketHours: 1 / FIVE_MINUTE_BUCKETS },
  "24h": { hours: 24, buckets: 24, bucketHours: 1 },
  "7d": { hours: 168, buckets: 7, bucketHours: 24 },
  "30d": { hours: 720, buckets: 30, bucketHours: 24 },
} as const satisfies Record<string, RangeConfig>;

const DAILY_BUCKET_HOURS = 24;
const DATE_SLICE = [5, 10] as const;
const TIME_SLICE = [11, 16] as const;
const HOUR_SLICE = [11, 13] as const;

function isRange(range: string): range is keyof typeof RANGES {
  return Object.prototype.hasOwnProperty.call(RANGES, range);
}

/** Bucket layout for a dashboard range ("1h", "24h", "7d", "30d"); unknown ranges fall back to 24h */
export function rangeConfig(range: string): RangeConfig {
  return isRange(range) ? RANGES[range] : RANGES["24h"];
}

/** Axis label for the bucket starting at `startMs`: a date for daily buckets, otherwise a time of day */
export function bucketLabel(cfg: RangeConfig, startMs: number): string {
  const iso = new Date(startMs).toISOString();
  if (cfg.bucketHours >= DAILY_BUCKET_HOURS) return iso.slice(...DATE_SLICE);
  if (cfg.bucketHours < 1) return iso.slice(...TIME_SLICE);
  return `${iso.slice(...HOUR_SLICE)}:00`;
}

/** Which bucket a time falls into; -1 before the first one, later times land in the last one */
export function bucketIndex(cfg: RangeConfig, bucketStartMs: number, ms: number): number {
  const idx = Math.min(cfg.buckets - 1, Math.floor((ms - bucketStartMs) / (cfg.bucketHours * HOUR_MS)));
  return idx < 0 ? -1 : idx;
}
