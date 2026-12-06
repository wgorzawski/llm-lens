import type { UnifiedTrace } from "@llm-lens/types";
import type { DemoState, TraceRecord, UserRecord } from "./records";
import type { DemoSnapshot } from "./snapshot";
import { DEMO_PASSWORD } from "./constants";
import { hashPassword } from "./lib/crypto";
import { deriveStatus } from "./repo/traces";

// Building the demo state from the build-time snapshot, and keeping it in localStorage.
// Snapshot traces are stored as references (id + the fields that can change), so the
// saved state stays small - the bulky content is read from the snapshot file again.

export const STORAGE_KEY = "llmlens_static_demo";
const PERSIST_FORMAT = 1;

interface SnapshotTraceRef {
  ref: string;
  userId: string;
  timestamp: string;
  starred: boolean;
}

type PersistedTrace = TraceRecord | SnapshotTraceRef;

interface PersistedState {
  format: typeof PERSIST_FORMAT;
  /** The snapshot this state grew from; a new deploy (new snapshot) starts over */
  snapshotExportedAt: string;
  state: Omit<DemoState, "traces"> & { traces: PersistedTrace[] };
}

function shiftMs(ms: number, shift: number): number {
  return ms + shift;
}

function shiftIso(iso: string, shift: number): string {
  return new Date(Date.parse(iso) + shift).toISOString();
}

function snapshotTrace(trace: UnifiedTrace, userId: string, shift: number, nowMs: number): TraceRecord {
  return {
    id: trace.id,
    userId,
    timestamp: shiftIso(trace.timestamp, shift),
    provider: trace.metadata.provider,
    model: trace.metadata.model,
    status: deriveStatus(trace.metadata),
    starred: trace.starred ?? false,
    replayOf: trace.replayOf ?? null,
    messages: trace.messages,
    usage: trace.usage,
    metadata: trace.metadata,
    raw: trace.raw,
    createdAt: nowMs,
    fromSnapshot: true,
  };
}

/** A fresh demo state: the snapshot's account, with every time moved forward to "now" */
export async function stateFromSnapshot(snapshot: DemoSnapshot, nowMs: number): Promise<DemoState> {
  const shift = nowMs - Date.parse(snapshot.exportedAt);
  const { user: u, org } = snapshot;
  const user: UserRecord = {
    ...u,
    passwordHash: await hashPassword(DEMO_PASSWORD),
    provider: "email",
    providerId: null,
    avatarUrl: null,
    totpSecret: null,
    totpEnabled: false,
    totpRecoveryCodes: [],
    totpLastStep: null,
    createdAt: shiftMs(nowMs, -shift),
  };
  return {
    users: [user],
    orgs: [{ ...org, logoUrl: null, webhookSecret: null, createdAt: user.createdAt }],
    members: snapshot.members.map((m) => ({
      ...m,
      orgSlug: org.slug,
      role: m.role === "admin" || m.role === "member" || m.role === "viewer" ? m.role : "owner",
      status: m.status === "pending" ? "pending" : "active",
      inviteToken: null,
      invitedAt: shiftMs(m.invitedAt, shift),
      joinedAt: m.joinedAt === null ? null : shiftMs(m.joinedAt, shift),
    })),
    traces: snapshot.traces.map((t) => snapshotTrace(t, u.id, shift, nowMs)),
    notes: snapshot.notes.map((n) => ({ ...n, createdAt: shiftMs(n.createdAt, shift) })),
    apiKeys: snapshot.keys.map((k) => ({
      ...k,
      userId: u.id,
      keyHash: null,
      createdAt: shiftMs(k.createdAt, shift),
      lastUsedAt: k.lastUsedAt === null ? null : shiftMs(k.lastUsedAt, shift),
    })),
    sessions: [],
    pageviews: [],
    pings: [],
  };
}

function toPersisted(row: TraceRecord): PersistedTrace {
  return row.fromSnapshot ? { ref: row.id, userId: row.userId, timestamp: row.timestamp, starred: row.starred } : row;
}

export function serializeState(state: DemoState, snapshot: DemoSnapshot): string {
  const persisted: PersistedState = {
    format: PERSIST_FORMAT,
    snapshotExportedAt: snapshot.exportedAt,
    state: { ...state, traces: state.traces.map(toPersisted) },
  };
  return JSON.stringify(persisted);
}

function isRef(trace: PersistedTrace): trace is SnapshotTraceRef {
  return "ref" in trace;
}

function isPersistedState(value: unknown): value is PersistedState {
  const v = value as Partial<PersistedState> | null;
  return !!v && v.format === PERSIST_FORMAT && !!v.state && Array.isArray(v.state.traces);
}

/** The saved state, or null when there is none or it belongs to another snapshot */
export function deserializeState(text: string | null, snapshot: DemoSnapshot, nowMs: number): DemoState | null {
  if (!text) return null;
  try {
    const parsed: unknown = JSON.parse(text);
    if (!isPersistedState(parsed) || parsed.snapshotExportedAt !== snapshot.exportedAt) return null;
    const originals = new Map(snapshot.traces.map((t) => [t.id, t]));
    const traces = parsed.state.traces.flatMap((t): TraceRecord[] => {
      if (!isRef(t)) return [t];
      const original = originals.get(t.ref);
      if (!original) return [];
      return [{ ...snapshotTrace(original, t.userId, 0, nowMs), timestamp: t.timestamp, starred: t.starred }];
    });
    return { ...parsed.state, traces };
  } catch {
    return null;
  }
}
