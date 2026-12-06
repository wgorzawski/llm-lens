import type { StaticDb } from "../db";
import { PENDING_2FA_TOKEN_TTL_MS, TOKEN_TTL_MS } from "../constants";
import { signToken, type TokenPayload } from "../lib/token";
import { createSession, findSession, touchSession } from "../repo/sessions";

// Port of apps/api/src/services/auth-tokens.ts: sign-in tokens are tied to a session row
// and stop working as soon as it is revoked.

const TOUCH_EVERY_MS = 5 * 60 * 1000;
const SESSION_EXPIRED = "Session expired - please sign in again";
/** What the sessions list shows for the browser itself - there is no server to see an IP */
const LOCAL_IP = "127.0.0.1";

/** User-agent substring -> device name, first match wins */
const DEVICES = [
  ["iPhone", "iPhone"],
  ["Android", "Android"],
  ["Macintosh", "Mac"],
  ["Windows", "Windows PC"],
  ["Linux", "Linux"],
] as const;

export function deviceFromUserAgent(ua: string): string {
  return DEVICES.find(([needle]) => ua.includes(needle))?.[1] ?? "Unknown device";
}

export function issueSessionToken(db: StaticDb, user: { id: string; email: string }, userAgent: string): string {
  const session = createSession(db, user.id, deviceFromUserAgent(userAgent), LOCAL_IP, userAgent);
  return signToken({ userId: user.id, email: user.email, sid: session.id, exp: db.now() + TOKEN_TTL_MS });
}

export function issuePendingTwoFactorToken(db: StaticDb, user: { id: string; email: string }): string {
  return signToken({ userId: user.id, email: user.email, pending2fa: true, exp: db.now() + PENDING_2FA_TOKEN_TTL_MS });
}

/** Error message for an unusable token payload, null when the token is fine */
export function checkTokenPayload(db: StaticDb, payload: TokenPayload): string | null {
  if (payload.pending2fa) return "Two-factor authentication required";
  if (!payload.sid) return SESSION_EXPIRED;
  const session = findSession(db, payload.sid);
  if (!session || session.userId !== payload.userId) return SESSION_EXPIRED;
  if (db.now() - session.lastActiveAt > TOUCH_EVERY_MS) touchSession(db, session.id);
  return null;
}
