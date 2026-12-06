import type { TraceMessage, TraceMetadata, TraceUsage } from "@llm-lens/types";

// In-memory counterparts of the API's tables (apps/api/src/db/schema.ts). JSON columns
// are kept parsed; everything else keeps the column's name and meaning.

export type MemberRole = "owner" | "admin" | "member" | "viewer";
export type TraceStatus = "ok" | "warn" | "err";

export interface UserRecord {
  id: string;
  email: string;
  passwordHash: string;
  provider: string;
  providerId: string | null;
  org: string;
  plan: string;
  displayName: string;
  handle: string | null;
  timezone: string;
  locale: string;
  dateFormat: string;
  preferences: Record<string, unknown>;
  avatarUrl: string | null;
  totpSecret: string | null;
  totpEnabled: boolean;
  totpRecoveryCodes: string[];
  totpLastStep: number | null;
  createdAt: number;
}

export interface TraceRecord {
  id: string;
  userId: string;
  timestamp: string;
  provider: string;
  model: string;
  status: TraceStatus;
  starred: boolean;
  replayOf: string | null;
  messages: TraceMessage[];
  usage: TraceUsage;
  metadata: TraceMetadata;
  raw?: unknown;
  createdAt: number;
  /** Content comes from the build-time snapshot (only starred/timestamp can change) */
  fromSnapshot?: boolean;
}

export interface ApiKeyRecord {
  id: string;
  userId: string;
  name: string;
  /** null for keys that came with the snapshot - their secret was never known */
  keyHash: string | null;
  env: string;
  scopes: string[];
  status: string;
  prefix: string;
  tail: string;
  lastUsedAt: number | null;
  createdAt: number;
}

export interface NoteRecord {
  id: string;
  traceId: string;
  userId: string;
  body: string;
  createdAt: number;
}

export interface SessionRecord {
  id: string;
  userId: string;
  device: string;
  ip: string;
  userAgent: string;
  createdAt: number;
  lastActiveAt: number;
}

export interface OrgRecord {
  slug: string;
  name: string;
  defaultEnv: string;
  retentionDays: number;
  logoUrl: string | null;
  webhookSecret: string | null;
  createdAt: number;
}

export interface MemberRecord {
  id: string;
  orgSlug: string;
  userId: string | null;
  email: string;
  role: MemberRole;
  status: "pending" | "active";
  inviteToken: string | null;
  invitedAt: number;
  joinedAt: number | null;
}

export interface PageviewRecord {
  id: string;
  path: string;
  visitorId: string;
  sessionId: string;
  createdAt: number;
}

export interface PingRecord {
  sessionId: string;
  path: string;
  lastSeenAt: number;
}

export interface DemoState {
  users: UserRecord[];
  traces: TraceRecord[];
  apiKeys: ApiKeyRecord[];
  notes: NoteRecord[];
  sessions: SessionRecord[];
  orgs: OrgRecord[];
  members: MemberRecord[];
  pageviews: PageviewRecord[];
  pings: PingRecord[];
}

export function emptyState(): DemoState {
  return { users: [], traces: [], apiKeys: [], notes: [], sessions: [], orgs: [], members: [], pageviews: [], pings: [] };
}
