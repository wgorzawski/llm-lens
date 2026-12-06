import type { StaticDb } from "../db";
import type { UserRecord } from "../records";
import { randomId } from "../lib/crypto";
import { LEGACY_PERSONAL_ORG, PRIVATE_ORG_PREFIX } from "../constants";

// Port of apps/api/src/db/users.repository.ts and db/scope.ts

const PRIVATE_ORG_ID_CHARS = 8;

/** A user's own, unshared org slug */
export function privateOrgSlug(userId: string): string {
  return `${PRIVATE_ORG_PREFIX}${userId.slice(0, PRIVATE_ORG_ID_CHARS)}`;
}

export function findUserById(db: StaticDb, id: string): UserRecord | null {
  return db.state.users.find((u) => u.id === id) ?? null;
}

export function findUserByEmail(db: StaticDb, email: string): UserRecord | null {
  const wanted = email.trim().toLowerCase();
  return db.state.users.find((u) => u.email.toLowerCase() === wanted) ?? null;
}

export function findUserByHandle(db: StaticDb, handle: string, excludeUserId: string): UserRecord | null {
  return db.state.users.find((u) => u.handle === handle && u.id !== excludeUserId) ?? null;
}

export function listOrgUserIds(db: StaticDb, org: string): string[] {
  return db.state.users.filter((u) => u.org === org).map((u) => u.id);
}

export function createUser(db: StaticDb, rawEmail: string, passwordHash: string): UserRecord {
  const id = randomId();
  const user: UserRecord = {
    id,
    email: rawEmail.trim().toLowerCase(),
    passwordHash,
    provider: "email",
    providerId: null,
    org: privateOrgSlug(id),
    plan: "free",
    displayName: "",
    handle: null,
    timezone: "UTC",
    locale: "en-US",
    dateFormat: "iso",
    preferences: {},
    avatarUrl: null,
    totpSecret: null,
    totpEnabled: false,
    totpRecoveryCodes: [],
    totpLastStep: null,
    createdAt: db.now(),
  };
  return db.insert("users", user);
}

export function updateUser(db: StaticDb, userId: string, patch: Partial<UserRecord>): UserRecord | null {
  db.update("users", (u) => u.id === userId, patch);
  return findUserById(db, userId);
}

export function updatePreferences(db: StaticDb, user: UserRecord, preferences: Record<string, unknown>): Record<string, unknown> {
  const merged = { ...user.preferences, ...preferences };
  updateUser(db, user.id, { preferences: merged });
  return merged;
}

/** Records a used TOTP time-step; false when that step (or a later one) was already used */
export function claimTotpStep(db: StaticDb, user: UserRecord, step: number): boolean {
  if (user.totpLastStep !== null && user.totpLastStep >= step) return false;
  updateUser(db, user.id, { totpLastStep: step });
  return true;
}

export function consumeRecoveryCode(db: StaticDb, user: UserRecord, codeHash: string): boolean {
  if (!user.totpRecoveryCodes.includes(codeHash)) return false;
  updateUser(db, user.id, { totpRecoveryCodes: user.totpRecoveryCodes.filter((c) => c !== codeHash) });
  return true;
}

/**
 * Whose traces a user can see: everyone in their organization. "personal" (legacy default,
 * also given to people removed from an org) is never shared - it means "just me".
 */
export function visibleUserIds(db: StaticDb, userId: string): string[] {
  const user = findUserById(db, userId);
  if (!user?.org || user.org === LEGACY_PERSONAL_ORG) return [userId];
  const ids = listOrgUserIds(db, user.org);
  return ids.includes(userId) ? ids : [...ids, userId];
}
