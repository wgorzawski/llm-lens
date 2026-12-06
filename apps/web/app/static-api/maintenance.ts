import type { StaticDb } from "./db";
import { DAY_MS, DEMO_MIN_RETENTION_DAYS } from "./constants";
import { listOrgUserIds } from "./repo/users";

// What the public demo server runs every hour (services/demo-maintenance.ts): traces are
// shifted so each user's newest one is "now", then retention deletes traces older than
// the org's setting - never less than the demo floor of 30 days.

function shiftIso(iso: string, ms: number): string {
  const time = Date.parse(iso);
  return Number.isFinite(time) ? new Date(time + ms).toISOString() : iso;
}

/** services/demo-refresh.ts: keeps the spacing between traces, so charts keep their shape */
export function refreshTimestamps(db: StaticDb): void {
  const latestByUser = db.state.traces.reduce((acc, row) => {
    const latest = acc.get(row.userId);
    return latest !== undefined && latest >= row.timestamp ? acc : acc.set(row.userId, row.timestamp);
  }, new Map<string, string>());
  const now = db.now();
  const shiftByUser = new Map(
    [...latestByUser]
      .map(([userId, latest]) => [userId, now - Date.parse(latest)] as const)
      .filter(([, shift]) => Number.isFinite(shift) && shift > 0),
  );
  db.updateWith("traces", (row) => shiftByUser.has(row.userId), (row) => {
    const shift = shiftByUser.get(row.userId);
    return shift === undefined ? {} : { timestamp: shiftIso(row.timestamp, shift) };
  });
}

/** services/retention.ts with the demo's minimum retention; returns how many traces it deleted */
export function enforceRetention(db: StaticDb, minRetentionDays = DEMO_MIN_RETENTION_DAYS): number {
  return db.state.orgs
    .filter((org) => org.retentionDays > 0)
    .map((org) => {
      const cutoff = new Date(db.now() - Math.max(org.retentionDays, minRetentionDays) * DAY_MS).toISOString();
      const owners = new Set(listOrgUserIds(db, org.slug));
      return db.remove("traces", (row) => owners.has(row.userId) && row.timestamp < cutoff).length;
    })
    .reduce((total, n) => total + n, 0);
}

export function runMaintenance(db: StaticDb): void {
  refreshTimestamps(db);
  enforceRetention(db);
}
