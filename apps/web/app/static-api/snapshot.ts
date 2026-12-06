import type { UnifiedTrace } from "@llm-lens/types";

// The demo account's data as the real API serves it, captured at build time by
// scripts/build-demo-snapshot.ts (which runs the real demo seed through the real API).
// Times are absolute as of `exportedAt`; the static backend shifts them on load so the
// newest trace lands at "now", just like services/demo-refresh.ts does on the server.

export const SNAPSHOT_FORMAT = 1;
export const SNAPSHOT_FILE = "demo-snapshot.json";

export interface SnapshotUser {
  id: string;
  email: string;
  org: string;
  plan: string;
  displayName: string;
  handle: string | null;
  timezone: string;
  locale: string;
  dateFormat: string;
  preferences: Record<string, unknown>;
}

export interface SnapshotOrg {
  slug: string;
  name: string;
  defaultEnv: string;
  retentionDays: number;
}

export interface SnapshotMember {
  id: string;
  userId: string | null;
  email: string;
  role: string;
  status: string;
  invitedAt: number;
  joinedAt: number | null;
}

export interface SnapshotNote {
  id: string;
  traceId: string;
  userId: string;
  body: string;
  createdAt: number;
}

export interface SnapshotApiKey {
  id: string;
  name: string;
  env: string;
  scopes: string[];
  status: string;
  prefix: string;
  tail: string;
  lastUsedAt: number | null;
  createdAt: number;
}

export interface DemoSnapshot {
  format: typeof SNAPSHOT_FORMAT;
  seedVersion: number;
  exportedAt: string;
  user: SnapshotUser;
  org: SnapshotOrg;
  members: SnapshotMember[];
  traces: UnifiedTrace[];
  notes: SnapshotNote[];
  keys: SnapshotApiKey[];
}

export function isDemoSnapshot(value: unknown): value is DemoSnapshot {
  const v = value as Partial<DemoSnapshot> | null;
  return !!v && v.format === SNAPSHOT_FORMAT && Array.isArray(v.traces) && !!v.user && !!v.org;
}
