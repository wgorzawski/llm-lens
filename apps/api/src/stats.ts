/** Compare-vs-prior deltas are clamped to this magnitude (see `deltaPct`) */
export const MAX_DELTA_PCT = 999;

/** Nearest-rank percentile (p in 0-100); 0 for an empty list */
export function percentile(values: number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.max(0, Math.ceil((sorted.length * p) / 100) - 1)] ?? 0;
}

/**
 * Percentage change from `previous` to `current` for the dashboard KPI cards.
 *
 * A nearly empty prior period makes the percentage meaningless: a tiny `previous`
 * gives numbers like +7814%, and `previous = 0` used to render as "0%" even when
 * the current period had data. So `previous = 0` returns `null` (the web app shows
 * "new" / an em dash instead) and the ratio is clamped to +/-MAX_DELTA_PCT, which
 * the web app renders as ">999%".
 */
export function deltaPct(current: number, previous: number): number | null {
  if (previous === 0) return null;
  const pct = ((current - previous) / previous) * 100;
  return Math.max(-MAX_DELTA_PCT, Math.min(pct, MAX_DELTA_PCT));
}
