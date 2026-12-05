export interface RangeConfig {
  hours: number;
  buckets: number;
  bucketHours: number;
}

const RANGES: Record<string, RangeConfig> = {
  "1h":  { hours: 1,   buckets: 12, bucketHours: 1 / 12 },
  "24h": { hours: 24,  buckets: 24, bucketHours: 1 },
  "7d":  { hours: 168, buckets: 7,  bucketHours: 24 },
  "30d": { hours: 720, buckets: 30, bucketHours: 24 },
};

export const HOUR_MS = 3_600_000;

/** Bucket layout for a dashboard range ("1h", "24h", "7d", "30d"); unknown ranges fall back to 24h */
export function rangeConfig(range: string): RangeConfig {
  return RANGES[range] ?? RANGES["24h"]!;
}

/** Axis label for the bucket starting at `startMs`: a date for daily buckets, otherwise a time of day */
export function bucketLabel(cfg: RangeConfig, startMs: number): string {
  const iso = new Date(startMs).toISOString();
  if (cfg.bucketHours >= 24) return iso.slice(5, 10);
  if (cfg.bucketHours < 1) return iso.slice(11, 16);
  return `${iso.slice(11, 13)}:00`;
}
