import type { AuthedContext, Route } from "../router";
import type { UserRecord } from "../records";
import { fail, STATUS } from "../http";
import { DEMO_EMAIL, MIN_PASSWORD_LENGTH } from "../constants";
import { hashPassword, verifyPassword } from "../lib/crypto";
import { generateRecoveryCodes, generateTotpSecret, hashRecoveryCode, totpKeyUri } from "../lib/totp";
import { deleteOtherSessions } from "../repo/sessions";
import { findUserByEmail, findUserByHandle, updatePreferences, updateUser } from "../repo/users";
import { validatePreferences } from "../services/preferences";
import { recordUserFail, userLocked, verifyFreshTotp, verifyTotpOrRecoveryCode } from "../services/totp-guard";
import { fileFromBody, imageToDataUrl } from "../services/uploads";
import { bodyOf, NO_CONTENT, requireUser, stringField } from "./common";

// Port of apps/api/src/controllers/users.controller.ts. Avatars are kept as data: URLs;
// test notifications are accepted but not sent (there is no server to send them from).

export interface Me {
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
  totpEnabled: boolean;
  avatarUrl: string | null;
  isInstanceAdmin: boolean;
}

const TOO_MANY_ATTEMPTS = "Too many failed attempts - try again later";
const INVALID_CODE = "Invalid code";
const TOTP_NOT_ENABLED = "Two-factor authentication is not enabled";
const PROFILE_FIELDS = ["displayName", "timezone", "locale", "dateFormat"] as const;
const NOTIFICATION_CHANNELS = {
  slack: "slackWebhookUrl",
  pagerduty: "pagerdutyKey",
  webhook: "outboundWebhookUrl",
} as const satisfies Record<string, string>;

/** The demo account administers the demo "instance" (site analytics on the dashboard) */
export function isInstanceAdmin(email: string): boolean {
  return email.toLowerCase() === DEMO_EMAIL;
}

export function toMe(user: UserRecord): Me {
  return {
    id: user.id,
    email: user.email,
    org: user.org,
    plan: user.plan,
    displayName: user.displayName,
    handle: user.handle,
    timezone: user.timezone,
    locale: user.locale,
    dateFormat: user.dateFormat,
    preferences: user.preferences,
    totpEnabled: user.totpEnabled,
    avatarUrl: user.avatarUrl,
    isInstanceAdmin: isInstanceAdmin(user.email),
  };
}

function updated(ctx: AuthedContext, patch: Partial<UserRecord>): Me {
  const user = updateUser(ctx.db, ctx.user.userId, patch);
  return user ? toMe(user) : fail(STATUS.notFound, "User not found");
}

function getMe(ctx: AuthedContext): Me {
  return toMe(requireUser(ctx));
}

function updateMe(ctx: AuthedContext): Me {
  const body = bodyOf(ctx);
  const handle = body["handle"];
  const trimmedHandle = typeof handle === "string" ? handle.trim() : "";
  if (trimmedHandle && findUserByHandle(ctx.db, trimmedHandle, ctx.user.userId)) fail(STATUS.conflict, "Handle is already taken");

  const profile = Object.fromEntries(PROFILE_FIELDS.filter((key) => body[key] !== undefined).map((key) => [key, body[key]]));
  const handlePatch = handle === undefined ? {} : { handle: trimmedHandle || null };
  return updated(ctx, { ...profile, ...handlePatch });
}

async function updatePassword(ctx: AuthedContext): Promise<undefined> {
  const body = bodyOf(ctx);
  const currentPassword = stringField(body, "currentPassword");
  const newPassword = stringField(body, "newPassword");
  if (!currentPassword || !newPassword) fail(STATUS.badRequest, "currentPassword and newPassword are required");
  if (newPassword.length < MIN_PASSWORD_LENGTH) fail(STATUS.badRequest, "New password must be at least 8 characters");
  const user = requireUser(ctx);
  if (!(await verifyPassword(currentPassword, user.passwordHash))) fail(STATUS.badRequest, "Current password is incorrect");
  updateUser(ctx.db, user.id, { passwordHash: await hashPassword(newPassword) });
  deleteOtherSessions(ctx.db, user.id, ctx.user.sid); // a changed password signs out every other device
  return NO_CONTENT;
}

function updateMyPreferences(ctx: AuthedContext): { preferences: Record<string, unknown> } {
  const checked = validatePreferences(ctx.body);
  if (typeof checked === "string") return fail(STATUS.badRequest, checked);
  return { preferences: updatePreferences(ctx.db, requireUser(ctx), checked) };
}

async function changeEmail(ctx: AuthedContext): Promise<Me> {
  const body = bodyOf(ctx);
  const email = stringField(body, "email")?.trim().toLowerCase();
  if (!email) return fail(STATUS.badRequest, "email is required");
  const user = requireUser(ctx);
  const password = stringField(body, "password");
  if (!password) fail(STATUS.badRequest, "Current password is required");
  if (!(await verifyPassword(password, user.passwordHash))) fail(STATUS.badRequest, "Password is incorrect");
  const existing = findUserByEmail(ctx.db, email);
  if (existing && existing.id !== user.id) fail(STATUS.conflict, "Email is already in use");
  return updated(ctx, { email });
}

async function uploadAvatar(ctx: AuthedContext): Promise<{ avatarUrl: string }> {
  requireUser(ctx);
  const avatarUrl = await imageToDataUrl(fileFromBody(ctx.body));
  updateUser(ctx.db, ctx.user.userId, { avatarUrl });
  return { avatarUrl };
}

function deleteAvatar(ctx: AuthedContext): undefined {
  updateUser(ctx.db, requireUser(ctx).id, { avatarUrl: null });
  return NO_CONTENT;
}

async function setupTotp(ctx: AuthedContext): Promise<{ secret: string; uri: string; qrCode: string }> {
  const user = requireUser(ctx);
  if (user.totpEnabled) fail(STATUS.badRequest, "Two-factor authentication is already enabled");
  const secret = generateTotpSecret();
  updateUser(ctx.db, user.id, { totpSecret: secret, totpEnabled: false, totpLastStep: null });
  const uri = totpKeyUri(user.email, secret);
  const { toDataURL } = await import("qrcode");
  return { secret, uri, qrCode: await toDataURL(uri) };
}

function guardAttempts(ctx: AuthedContext, user: UserRecord): void {
  if (userLocked(user.id, ctx.db.now())) fail(STATUS.tooManyRequests, TOO_MANY_ATTEMPTS);
}

function rejectCode(ctx: AuthedContext, user: UserRecord): never {
  recordUserFail(user.id, ctx.db.now());
  return fail(STATUS.badRequest, INVALID_CODE);
}

function codeOf(ctx: AuthedContext): string {
  const code = bodyOf(ctx)["code"];
  return code === undefined || code === null ? "" : String(code);
}

async function enableWithNewCodes(ctx: AuthedContext, user: UserRecord): Promise<{ recoveryCodes: string[] }> {
  const recoveryCodes = generateRecoveryCodes();
  const hashes = await Promise.all(recoveryCodes.map(hashRecoveryCode));
  updateUser(ctx.db, user.id, { totpEnabled: true, totpRecoveryCodes: hashes });
  return { recoveryCodes };
}

async function verifyTotp(ctx: AuthedContext): Promise<{ recoveryCodes: string[] }> {
  const user = requireUser(ctx);
  if (!user.totpSecret) fail(STATUS.badRequest, "Start setup first");
  guardAttempts(ctx, user);
  if (!(await verifyFreshTotp(ctx.db, user, codeOf(ctx)))) rejectCode(ctx, user);
  return enableWithNewCodes(ctx, user);
}

async function disableTotp(ctx: AuthedContext): Promise<undefined> {
  const user = requireUser(ctx);
  if (!user.totpEnabled) fail(STATUS.badRequest, TOTP_NOT_ENABLED);
  guardAttempts(ctx, user);
  if (!(await verifyTotpOrRecoveryCode(ctx.db, user, codeOf(ctx)))) rejectCode(ctx, user);
  updateUser(ctx.db, user.id, { totpEnabled: false, totpSecret: null, totpRecoveryCodes: [] });
  return NO_CONTENT;
}

async function regenerateRecoveryCodes(ctx: AuthedContext): Promise<{ recoveryCodes: string[] }> {
  const user = requireUser(ctx);
  if (!user.totpEnabled || !user.totpSecret) fail(STATUS.badRequest, TOTP_NOT_ENABLED);
  guardAttempts(ctx, user);
  if (!(await verifyFreshTotp(ctx.db, user, codeOf(ctx)))) rejectCode(ctx, user);
  return enableWithNewCodes(ctx, user);
}

function isConfigured(user: UserRecord, channel: string): boolean {
  if (channel === "email") return true;
  if (!Object.prototype.hasOwnProperty.call(NOTIFICATION_CHANNELS, channel)) return false;
  return !!user.preferences[NOTIFICATION_CHANNELS[channel as keyof typeof NOTIFICATION_CHANNELS]];
}

function testNotification(ctx: AuthedContext): { ok: true } {
  const user = requireUser(ctx);
  const channel = stringField(bodyOf(ctx), "channel");
  if (!channel || !isConfigured(user, channel)) fail(STATUS.badRequest, "Unknown or unconfigured channel");
  return { ok: true };
}

function notificationCapabilities(): { email: boolean; alerts: boolean } {
  return { email: true, alerts: true };
}

const ME = "/users/me";
const TWO_FA = `${ME}/2fa`;

export const userRoutes: Route[] = [
  { method: "GET", path: ME, handler: getMe },
  { method: "PATCH", path: ME, handler: updateMe },
  { method: "PATCH", path: `${ME}/password`, handler: updatePassword },
  { method: "PATCH", path: `${ME}/preferences`, handler: updateMyPreferences },
  { method: "PATCH", path: `${ME}/email`, handler: changeEmail },
  { method: "POST", path: `${ME}/avatar`, handler: uploadAvatar },
  { method: "DELETE", path: `${ME}/avatar`, handler: deleteAvatar },
  { method: "POST", path: `${TWO_FA}/setup`, handler: setupTotp },
  { method: "POST", path: `${TWO_FA}/verify`, handler: verifyTotp },
  { method: "POST", path: `${TWO_FA}/disable`, handler: disableTotp },
  { method: "POST", path: `${TWO_FA}/recovery-codes/regenerate`, handler: regenerateRecoveryCodes },
  { method: "POST", path: `${ME}/notifications/test`, handler: testNotification },
  { method: "GET", path: `${ME}/notifications/capabilities`, handler: notificationCapabilities },
];
