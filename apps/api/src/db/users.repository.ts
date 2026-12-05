import { eq, and, ne, or, isNull, lt, sql } from "drizzle-orm";
import { db, users } from "./index";

/** A user's own, unshared org slug */
export function privateOrgSlug(userId: string): string {
  return `org-${userId.slice(0, 8)}`;
}

export async function listOrgUserIds(org: string): Promise<string[]> {
  const rows = await db.select({ id: users.id }).from(users).where(eq(users.org, org));
  return rows.map((r) => r.id);
}

export async function createUser(rawEmail: string, passwordHash: string, provider = "email", providerId?: string) {
  const email = rawEmail.trim().toLowerCase();
  const id = crypto.randomUUID();
  const org = privateOrgSlug(id);
  await db.insert(users).values({ id, email, passwordHash, provider, providerId: providerId ?? null, org });
  return { id, email };
}

export async function hasAnyUser(): Promise<boolean> {
  const rows = await db.select({ id: users.id }).from(users).limit(1);
  return rows.length > 0;
}

export async function findUserByEmail(email: string) {
  const rows = await db.select().from(users).where(sql`lower(${users.email}) = ${email.trim().toLowerCase()}`).limit(1);
  return rows[0] ?? null;
}

export async function findUserById(id: string) {
  const rows = await db.select().from(users).where(eq(users.id, id)).limit(1);
  return rows[0] ?? null;
}

export async function findUserByHandle(handle: string, excludeUserId: string) {
  const rows = await db
    .select()
    .from(users)
    .where(and(eq(users.handle, handle), ne(users.id, excludeUserId)))
    .limit(1);
  return rows[0] ?? null;
}

export type OAuthUserResult =
  | { ok: true; user: { id: string; email: string; totpEnabled: boolean } }
  | { ok: false; reason: "email_exists" };

/**
 * Signs in (or creates) the user behind an OAuth identity. There is no email verification on
 * password accounts, so an OAuth identity is never auto-linked to a pre-existing account that
 * was created another way - that would let anyone who controls an address take over an account
 * registered with it.
 */
export async function findOrCreateOAuthUser(email: string, provider: string, providerId: string): Promise<OAuthUserResult> {
  const existing = await findUserByEmail(email);
  if (existing) {
    if (existing.provider === provider && existing.providerId === providerId) {
      return { ok: true, user: { id: existing.id, email: existing.email, totpEnabled: existing.totpEnabled } };
    }
    return { ok: false, reason: "email_exists" };
  }
  const created = await createUser(email, "", provider, providerId);
  return { ok: true, user: { ...created, totpEnabled: false } };
}

export interface ProfileUpdate {
  displayName?: string;
  handle?: string | null;
  timezone?: string;
  locale?: string;
  dateFormat?: string;
}

export async function updateProfile(userId: string, update: ProfileUpdate) {
  await db.update(users).set(update).where(eq(users.id, userId));
  return findUserById(userId);
}

export async function updatePasswordHash(userId: string, passwordHash: string) {
  await db.update(users).set({ passwordHash }).where(eq(users.id, userId));
}

export async function updateUserOrgSlug(userId: string, org: string) {
  await db.update(users).set({ org }).where(eq(users.id, userId));
}

export async function updatePreferences(userId: string, preferences: Record<string, unknown>) {
  const user = await findUserById(userId);
  if (!user) return null;
  const merged = { ...JSON.parse(user.preferences), ...preferences };
  await db.update(users).set({ preferences: JSON.stringify(merged) }).where(eq(users.id, userId));
  return merged;
}

export async function setPendingTotpSecret(userId: string, secret: string) {
  await db.update(users).set({ totpSecret: secret, totpEnabled: false, totpLastStep: null }).where(eq(users.id, userId));
}

export async function enableTotp(userId: string, recoveryCodeHashes: string[]) {
  await db
    .update(users)
    .set({ totpEnabled: true, totpRecoveryCodes: JSON.stringify(recoveryCodeHashes) })
    .where(eq(users.id, userId));
}

export async function disableTotp(userId: string) {
  await db
    .update(users)
    .set({ totpEnabled: false, totpSecret: null, totpRecoveryCodes: "[]" })
    .where(eq(users.id, userId));
}

/** Records a used TOTP time-step; false when that step (or a later one) was already used */
export async function claimTotpStep(userId: string, step: number): Promise<boolean> {
  const result = await db
    .update(users)
    .set({ totpLastStep: step })
    .where(and(eq(users.id, userId), or(isNull(users.totpLastStep), lt(users.totpLastStep, step))));
  return (result.rowsAffected ?? 0) > 0;
}

export async function updateEmail(userId: string, rawEmail: string) {
  const email = rawEmail.trim().toLowerCase();
  await db.update(users).set({ email }).where(eq(users.id, userId));
  return findUserById(userId);
}

export async function updateAvatarUrl(userId: string, avatarUrl: string | null) {
  await db.update(users).set({ avatarUrl }).where(eq(users.id, userId));
}

export async function consumeRecoveryCode(userId: string, codeHash: string): Promise<boolean> {
  const user = await findUserById(userId);
  if (!user) return false;
  const codes: string[] = JSON.parse(user.totpRecoveryCodes);
  if (!codes.includes(codeHash)) return false;
  await db
    .update(users)
    .set({ totpRecoveryCodes: JSON.stringify(codes.filter((c) => c !== codeHash)) })
    .where(eq(users.id, userId));
  return true;
}
