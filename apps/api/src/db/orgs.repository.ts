import { eq } from "drizzle-orm";
import { db, orgs, orgMembers, users } from "./index";
import { defaultRetentionDays } from "../services/instance";
import { deleteTracesOfUsersTx } from "./repository";
import { privateOrgSlug } from "./users.repository";

export async function getOrg(slug: string) {
  const rows = await db.select().from(orgs).where(eq(orgs.slug, slug)).limit(1);
  return rows[0] ?? null;
}

export async function updateLogoUrl(slug: string, logoUrl: string | null) {
  await db.update(orgs).set({ logoUrl }).where(eq(orgs.slug, slug));
}

export interface OrgUpdate {
  slug?: string;
  name?: string;
  defaultEnv?: string;
  retentionDays?: number;
}

export async function upsertOrg(currentSlug: string, update: OrgUpdate) {
  const existing = await getOrg(currentSlug);
  const nextSlug = update.slug ?? currentSlug;
  if (!existing) {
    const row = {
      slug: nextSlug,
      name: update.name ?? currentSlug,
      defaultEnv: update.defaultEnv ?? "production",
      retentionDays: update.retentionDays ?? defaultRetentionDays,
    };
    await db.insert(orgs).values(row);
    return getOrg(nextSlug);
  }
  if (nextSlug !== currentSlug) {
    await db.insert(orgs).values({
      slug: nextSlug,
      name: update.name ?? existing.name,
      defaultEnv: update.defaultEnv ?? existing.defaultEnv,
      retentionDays: update.retentionDays ?? existing.retentionDays,
    });
    await db.delete(orgs).where(eq(orgs.slug, currentSlug));
    return getOrg(nextSlug);
  }
  await db.update(orgs).set(update).where(eq(orgs.slug, currentSlug));
  return getOrg(currentSlug);
}

export async function deleteOrg(slug: string) {
  await db.delete(orgs).where(eq(orgs.slug, slug));
}

export async function listAllOrgs() {
  return db.select().from(orgs);
}

/** True when the slug is used by any org or user outside `excludeSlug` (orgs, org_members and users.org) */
export async function isOrgSlugTaken(slug: string, excludeSlug: string): Promise<boolean> {
  if (slug === excludeSlug) return false;
  const [o] = await db.select({ s: orgs.slug }).from(orgs).where(eq(orgs.slug, slug)).limit(1);
  if (o) return true;
  const [m] = await db.select({ s: orgMembers.orgSlug }).from(orgMembers).where(eq(orgMembers.orgSlug, slug)).limit(1);
  if (m) return true;
  const [u] = await db.select({ s: users.id }).from(users).where(eq(users.org, slug)).limit(1);
  return !!u;
}

/** Atomically move every member, membership row and the org settings from one slug to another */
export async function renameOrgEverywhere(oldSlug: string, newSlug: string) {
  await db.transaction(async (tx) => {
    await tx.update(users).set({ org: newSlug }).where(eq(users.org, oldSlug));
    await tx.update(orgMembers).set({ orgSlug: newSlug }).where(eq(orgMembers.orgSlug, oldSlug));
    await tx.update(orgs).set({ slug: newSlug }).where(eq(orgs.slug, oldSlug));
  });
}

/** Delete an org in one go: its traces, its settings and memberships; every member moves to a fresh private org */
export async function dissolveOrg(slug: string, memberIds: string[], traceOwnerIds: string[]) {
  await db.transaction(async (tx) => {
    await deleteTracesOfUsersTx(tx, traceOwnerIds);
    for (const id of memberIds) {
      await tx.update(users).set({ org: privateOrgSlug(id) }).where(eq(users.id, id));
    }
    await tx.delete(orgMembers).where(eq(orgMembers.orgSlug, slug));
    await tx.delete(orgs).where(eq(orgs.slug, slug));
  });
}
