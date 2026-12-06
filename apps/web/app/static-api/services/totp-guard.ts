import type { StaticDb } from "../db";
import type { UserRecord } from "../records";
import { MINUTE_MS } from "../constants";
import { hashRecoveryCode, totpStepOf } from "../lib/totp";
import { claimTotpStep, consumeRecoveryCode } from "../repo/users";

// Port of apps/api/src/services/totp-guard.ts: failed second-factor attempts are counted
// per key (a pending-login token or a user) and the key is locked out after too many.

const MAX_FAILS = 5;
const LOCK_MS = 5 * MINUTE_MS;
const USER_MAX_FAILS = 15;
const USER_LOCK_MS = 15 * MINUTE_MS;

interface FailEntry {
  count: number;
  until: number;
}

const fails = new Map<string, FailEntry>();

function entry(key: string, windowMs: number, now: number): FailEntry {
  const existing = fails.get(key);
  if (existing && existing.until > now) return existing;
  const fresh = { count: 0, until: now + windowMs };
  fails.set(key, fresh);
  return fresh;
}

export function isLocked(key: string, now: number, max = MAX_FAILS): boolean {
  const e = fails.get(key);
  return !!e && e.until > now && e.count >= max;
}

export function recordFail(key: string, now: number, max = MAX_FAILS, windowMs = LOCK_MS): void {
  const e = entry(key, windowMs, now);
  const count = e.count + 1;
  fails.set(key, { count, until: count >= max ? now + windowMs : e.until });
}

export function blockKey(key: string, now: number): void {
  fails.set(key, { count: MAX_FAILS, until: now + LOCK_MS });
}

export function clearFails(key: string): void {
  fails.delete(key);
}

export const userKey = (userId: string): string => `u:${userId}`;
export const tokenKey = (token: string): string => `t:${token}`;
export const userLocked = (userId: string, now: number): boolean => isLocked(userKey(userId), now, USER_MAX_FAILS);
export const recordUserFail = (userId: string, now: number): void => recordFail(userKey(userId), now, USER_MAX_FAILS, USER_LOCK_MS);

/** A TOTP code valid for a time-step that hasn't been used yet (marks the step as used) */
export async function verifyFreshTotp(db: StaticDb, user: UserRecord, code: string): Promise<boolean> {
  if (!user.totpSecret) return false;
  const step = await totpStepOf(code, user.totpSecret, db.now());
  return step !== null && claimTotpStep(db, user, step);
}

export async function verifyTotpOrRecoveryCode(db: StaticDb, user: UserRecord, code: string): Promise<boolean> {
  return (await verifyFreshTotp(db, user, code)) || consumeRecoveryCode(db, user, await hashRecoveryCode(code));
}
