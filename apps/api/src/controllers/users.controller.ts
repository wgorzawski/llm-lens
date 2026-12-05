import { isInstanceAdmin } from "../services/instance";
import { Controller, GET, PATCH, POST, DELETE } from "fastify-decorators";
import { BCRYPT_ROUNDS } from "../constants";
import { deleteOtherSessions } from "../db/sessions.repository";
import { validatePreferences } from "../services/preferences";
import { sendSlack, sendPagerDuty, sendWebhook, type Notification, type NotificationPrefs } from "../services/notify";
import { emailEnabled, sendEmail } from "../services/email";
import type { FastifyReply, FastifyRequest } from "fastify";
import { UPLOADS_DIR, saveImageUpload, deleteUpload } from "../services/uploads";
import { userLocked, recordUserFail, verifyFreshTotp, verifyTotpOrRecoveryCode } from "../services/totp-guard";
import bcrypt from "bcryptjs";
import QRCode from "qrcode";
import { mkdirSync } from "node:fs";
import path from "node:path";
import {
  findUserById,
  findUserByEmail,
  findUserByHandle,
  updateProfile,
  updatePasswordHash,
  updateEmail,
  updateAvatarUrl,
  updatePreferences,
  setPendingTotpSecret,
  enableTotp,
  disableTotp,
  type ProfileUpdate,
} from "../db/users.repository";
import {
  generateTotpSecret,
  totpKeyUri,
  hashRecoveryCode,
  generateRecoveryCodes,
} from "../services/totp";

type UserRow = NonNullable<Awaited<ReturnType<typeof findUserById>>>;

const TOTP_RATE_LIMIT = {
  max: parseInt(process.env["AUTH_RATE_LIMIT_MAX"] ?? "10", 10),
  timeWindow: "1 minute",
};

async function verifyTotpOrRecovery(user: UserRow, code: string): Promise<boolean> {
  return verifyTotpOrRecoveryCode(user, code);
}

const AVATARS_DIR = path.join(UPLOADS_DIR, "avatars");
mkdirSync(AVATARS_DIR, { recursive: true });

function toMe(user: UserRow) {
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
    preferences: JSON.parse(user.preferences),
    totpEnabled: user.totpEnabled,
    avatarUrl: user.avatarUrl ?? null,
    isInstanceAdmin: isInstanceAdmin(user.email),
  };
}

@Controller("/users")
export class UsersController {
  @GET("/me")
  async getMe(request: FastifyRequest, reply: FastifyReply) {
    const user = await findUserById(request.user.userId);
    if (!user) return reply.status(404).send({ error: "User not found" });
    return toMe(user);
  }

  @PATCH("/me")
  async updateMe(
    request: FastifyRequest<{ Body: ProfileUpdate }>,
    reply: FastifyReply
  ) {
    const { displayName, handle, timezone, locale, dateFormat } = request.body;

    if (handle != null && handle.trim()) {
      const existing = await findUserByHandle(handle.trim(), request.user.userId);
      if (existing) return reply.status(409).send({ error: "Handle is already taken" });
    }

    const update: ProfileUpdate = {};
    if (displayName !== undefined) update.displayName = displayName;
    if (handle !== undefined) update.handle = handle != null ? handle.trim() || null : null;
    if (timezone !== undefined) update.timezone = timezone;
    if (locale !== undefined) update.locale = locale;
    if (dateFormat !== undefined) update.dateFormat = dateFormat;

    const user = await updateProfile(request.user.userId, update);
    if (!user) return reply.status(404).send({ error: "User not found" });
    return toMe(user);
  }

  @PATCH("/me/password")
  async updatePassword(
    request: FastifyRequest<{ Body: { currentPassword: string; newPassword: string } }>,
    reply: FastifyReply
  ) {
    const { currentPassword, newPassword } = request.body;
    if (!currentPassword || !newPassword) {
      return reply.status(400).send({ error: "currentPassword and newPassword are required" });
    }
    if (newPassword.length < 8) {
      return reply.status(400).send({ error: "New password must be at least 8 characters" });
    }

    const user = await findUserById(request.user.userId);
    if (!user) return reply.status(404).send({ error: "User not found" });

    const valid = await bcrypt.compare(currentPassword, user.passwordHash);
    if (!valid) return reply.status(400).send({ error: "Current password is incorrect" });

    const newHash = await bcrypt.hash(newPassword, BCRYPT_ROUNDS);
    await updatePasswordHash(user.id, newHash);
    // a changed password signs out every other device
    await deleteOtherSessions(user.id, request.user.sid);
    return reply.status(204).send();
  }

  @PATCH("/me/preferences")
  async updateMyPreferences(
    request: FastifyRequest<{ Body: Record<string, unknown> }>,
    reply: FastifyReply
  ) {
    const checked = validatePreferences(request.body);
    if (typeof checked === "string") return reply.status(400).send({ error: checked });
    const preferences = await updatePreferences(request.user.userId, checked);
    if (!preferences) return reply.status(404).send({ error: "User not found" });
    return { preferences };
  }

  @PATCH("/me/email")
  async changeEmail(
    request: FastifyRequest<{ Body: { email: string; password?: string } }>,
    reply: FastifyReply
  ) {
    const { email, password } = request.body;
    if (typeof email !== "string" || !email.trim()) return reply.status(400).send({ error: "email is required" });

    const user = await findUserById(request.user.userId);
    if (!user) return reply.status(404).send({ error: "User not found" });

    // accounts with a password must confirm it; OAuth-only accounts have none
    if (user.passwordHash) {
      if (typeof password !== "string" || !password) return reply.status(400).send({ error: "Current password is required" });
      const valid = await bcrypt.compare(password, user.passwordHash);
      if (!valid) return reply.status(400).send({ error: "Password is incorrect" });
    }

    const existing = await findUserByEmail(email.trim().toLowerCase());
    if (existing && existing.id !== user.id) return reply.status(409).send({ error: "Email is already in use" });

    const updated = await updateEmail(user.id, email.trim().toLowerCase());
    if (!updated) return reply.status(404).send({ error: "User not found" });
    return toMe(updated);
  }

  @POST("/me/avatar")
  async uploadAvatar(request: FastifyRequest, reply: FastifyReply) {
    const user = await findUserById(request.user.userId);
    if (!user) return reply.status(404).send({ error: "User not found" });

    const data = await request.file();
    if (!data) return reply.status(400).send({ error: "No file provided" });

    const saved = await saveImageUpload(data, AVATARS_DIR);
    if (!saved.ok) return reply.status(saved.status).send({ error: saved.error });
    const filename = saved.filename;
    const previous = user.avatarUrl;

    const avatarUrl = `/uploads/avatars/${filename}`;
    await updateAvatarUrl(user.id, avatarUrl);
    await deleteUpload(previous, AVATARS_DIR);
    return { avatarUrl };
  }

  @DELETE("/me/avatar")
  async deleteAvatar(request: FastifyRequest, reply: FastifyReply) {
    const user = await findUserById(request.user.userId);
    if (!user) return reply.status(404).send({ error: "User not found" });
    await deleteUpload(user.avatarUrl, AVATARS_DIR);
    await updateAvatarUrl(user.id, null);
    return reply.status(204).send();
  }

  @POST("/me/2fa/setup")
  async setupTotp(request: FastifyRequest, reply: FastifyReply) {
    const user = await findUserById(request.user.userId);
    if (!user) return reply.status(404).send({ error: "User not found" });
    if (user.totpEnabled) return reply.status(400).send({ error: "Two-factor authentication is already enabled" });

    const secret = generateTotpSecret();
    await setPendingTotpSecret(user.id, secret);
    const uri = totpKeyUri(user.email, secret);
    const qrCode = await QRCode.toDataURL(uri);
    return { secret, uri, qrCode };
  }

  @POST("/me/2fa/verify", { config: { rateLimit: TOTP_RATE_LIMIT } })
  async verifyTotp(
    request: FastifyRequest<{ Body: { code: string } }>,
    reply: FastifyReply
  ) {
    const user = await findUserById(request.user.userId);
    if (!user) return reply.status(404).send({ error: "User not found" });
    if (!user.totpSecret) return reply.status(400).send({ error: "Start setup first" });

    if (userLocked(user.id)) return reply.status(429).send({ error: "Too many failed attempts - try again later" });
    if (!(await verifyFreshTotp(user, String(request.body?.code ?? "")))) {
      recordUserFail(user.id);
      return reply.status(400).send({ error: "Invalid code" });
    }

    const recoveryCodes = generateRecoveryCodes();
    await enableTotp(user.id, recoveryCodes.map(hashRecoveryCode));
    return { recoveryCodes };
  }

  @POST("/me/2fa/disable", { config: { rateLimit: TOTP_RATE_LIMIT } })
  async disable(
    request: FastifyRequest<{ Body: { code: string } }>,
    reply: FastifyReply
  ) {
    const user = await findUserById(request.user.userId);
    if (!user) return reply.status(404).send({ error: "User not found" });
    if (!user.totpEnabled) return reply.status(400).send({ error: "Two-factor authentication is not enabled" });

    if (userLocked(user.id)) return reply.status(429).send({ error: "Too many failed attempts - try again later" });
    if (!(await verifyTotpOrRecovery(user, String(request.body?.code ?? "")))) {
      recordUserFail(user.id);
      return reply.status(400).send({ error: "Invalid code" });
    }
    await disableTotp(user.id);
    return reply.status(204).send();
  }

  @POST("/me/2fa/recovery-codes/regenerate", { config: { rateLimit: TOTP_RATE_LIMIT } })
  async regenerateRecoveryCodes(
    request: FastifyRequest<{ Body: { code: string } }>,
    reply: FastifyReply
  ) {
    const user = await findUserById(request.user.userId);
    if (!user) return reply.status(404).send({ error: "User not found" });
    if (!user.totpEnabled || !user.totpSecret) {
      return reply.status(400).send({ error: "Two-factor authentication is not enabled" });
    }
    if (userLocked(user.id)) return reply.status(429).send({ error: "Too many failed attempts - try again later" });
    if (!(await verifyFreshTotp(user, String(request.body?.code ?? "")))) {
      recordUserFail(user.id);
      return reply.status(400).send({ error: "Invalid code" });
    }

    const recoveryCodes = generateRecoveryCodes();
    await enableTotp(user.id, recoveryCodes.map(hashRecoveryCode));
    return { recoveryCodes };
  }

  /** Sends a test message to one notification channel, from the server (Slack etc. refuse browser requests) */
  @POST("/me/notifications/test")
  async testNotification(
    request: FastifyRequest<{ Body: { channel?: string } }>,
    reply: FastifyReply
  ) {
    const user = await findUserById(request.user.userId);
    if (!user) return reply.status(404).send({ error: "User not found" });
    const prefs = JSON.parse(user.preferences || "{}") as NotificationPrefs;
    const channel = request.body?.channel;
    const n: Notification = {
      kind: "test",
      title: "Test notification",
      text: "Your LLM Lens notifications are working.",
      severity: "info",
    };
    try {
      if (channel === "slack" && prefs.slackWebhookUrl) await sendSlack(prefs.slackWebhookUrl, n);
      else if (channel === "pagerduty" && prefs.pagerdutyKey) await sendPagerDuty(prefs.pagerdutyKey, n, user.id);
      else if (channel === "webhook" && prefs.outboundWebhookUrl) await sendWebhook(prefs.outboundWebhookUrl, n);
      else if (channel === "email") {
        if (!emailEnabled()) return reply.status(400).send({ error: "E-mail is not configured on this server (SMTP_HOST)" });
        await sendEmail(user.email, "[LLM Lens] Test notification", n.text);
      } else return reply.status(400).send({ error: "Unknown or unconfigured channel" });
    } catch (err) {
      request.log.warn({ err, channel }, "Test notification failed");
      return reply.status(502).send({ error: "Delivery failed" });
    }
    return { ok: true };
  }

  /** What this server can send - the settings page hides what isn't configured */
  @GET("/me/notifications/capabilities")
  async notificationCapabilities() {
    return { email: emailEnabled(), alerts: process.env["DEMO_MODE"] !== "true" };
  }
}
