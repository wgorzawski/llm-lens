import { claimTotpStep, consumeRecoveryCode } from "../db/users.repository";
import { totpStepOf, hashRecoveryCode } from "./totp";

// Brute-force protection for second-factor codes: failed attempts are counted in memory per key
// (a pending-login token, or a user id) and the key is locked out after MAX_FAILS.

const MAX_FAILS = 5;
const LOCK_MS = 5 * 60_000;
const USER_MAX_FAILS = 15;
const USER_LOCK_MS = 15 * 60_000;

const fails = new Map<string, { count: number; until: number }>();

function entry(key: string, windowMs: number) {
  const now = Date.now();
  const e = fails.get(key);
  if (e && e.until > now) return e;
  const fresh = { count: 0, until: now + windowMs };
  fails.set(key, fresh);
  if (fails.size > 5000) for (const [k, v] of fails) if (v.until <= now) fails.delete(k);
  return fresh;
}

export function isLocked(key: string, max = MAX_FAILS): boolean {
  const e = fails.get(key);
  return !!e && e.until > Date.now() && e.count >= max;
}

export function recordFail(key: string, max = MAX_FAILS, windowMs = LOCK_MS): void {
  const e = entry(key, windowMs);
  e.count++;
  if (e.count >= max) e.until = Date.now() + windowMs;
}

export function blockKey(key: string): void {
  const e = entry(key, LOCK_MS);
  e.count = MAX_FAILS;
  e.until = Date.now() + LOCK_MS;
}

export function clearFails(key: string): void {
  fails.delete(key);
}

export const userKey = (userId: string) => `u:${userId}`;
export const tokenKey = (token: string) => `t:${token}`;
export const userLocked = (userId: string) => isLocked(userKey(userId), USER_MAX_FAILS);
export const recordUserFail = (userId: string) => recordFail(userKey(userId), USER_MAX_FAILS, USER_LOCK_MS);

/** A TOTP code valid for a time-step that hasn't been used yet (marks the step as used) */
export async function verifyFreshTotp(user: { id: string; totpSecret: string | null }, code: string): Promise<boolean> {
  if (!user.totpSecret) return false;
  const step = totpStepOf(code, user.totpSecret);
  return step !== null && (await claimTotpStep(user.id, step));
}

export async function verifyTotpOrRecoveryCode(user: { id: string; totpSecret: string | null }, code: string): Promise<boolean> {
  return (await verifyFreshTotp(user, code)) || (await consumeRecoveryCode(user.id, hashRecoveryCode(code)));
}
