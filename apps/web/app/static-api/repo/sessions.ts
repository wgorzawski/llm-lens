import type { StaticDb } from "../db";
import type { SessionRecord } from "../records";
import { randomId } from "../lib/crypto";

// Port of apps/api/src/db/sessions.repository.ts

const TABLE = "sessions";

export function createSession(db: StaticDb, userId: string, device: string, ip: string, userAgent: string): SessionRecord {
  const now = db.now();
  return db.insert(TABLE, { id: randomId(), userId, device, ip, userAgent, createdAt: now, lastActiveAt: now });
}

export function listSessions(db: StaticDb, userId: string): SessionRecord[] {
  return db.state.sessions.filter((s) => s.userId === userId).sort((a, b) => b.lastActiveAt - a.lastActiveAt);
}

export function findSession(db: StaticDb, id: string): SessionRecord | null {
  return db.state.sessions.find((s) => s.id === id) ?? null;
}

export function touchSession(db: StaticDb, id: string): void {
  db.update(TABLE, (s) => s.id === id, { lastActiveAt: db.now() });
}

export function deleteSession(db: StaticDb, id: string, userId: string): boolean {
  return !!db.remove(TABLE, (s) => s.id === id && s.userId === userId).length;
}

/** Revokes every session of the user except `keepId` (e.g. after a password change) */
export function deleteOtherSessions(db: StaticDb, userId: string, keepId: string | undefined): void {
  db.remove(TABLE, (s) => s.userId === userId && s.id !== keepId);
}
