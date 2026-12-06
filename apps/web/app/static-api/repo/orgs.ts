import type { StaticDb } from "../db";
import type { MemberRecord, MemberRole, OrgRecord } from "../records";
import { DEFAULT_RETENTION_DAYS, INVITE_TTL_MS } from "../constants";
import { randomBase64Url, randomId } from "../lib/crypto";
import { deleteTracesOfUsers } from "./traces";
import { privateOrgSlug } from "./users";

// Port of apps/api/src/db/orgs.repository.ts and org-members.repository.ts

export const MEMBER_ROLES: readonly MemberRole[] = ["owner", "admin", "member", "viewer"];
const INVITE_TOKEN_BYTES = 24;

export interface OrgUpdate {
  slug?: string;
  name?: string;
  defaultEnv?: string;
  retentionDays?: number;
}

export interface MemberView {
  id: string;
  userId: string | null;
  email: string;
  displayName: string;
  role: MemberRole;
  status: "pending" | "active";
  inviteToken: string | null;
  inviteExpiresAt: number | null;
  invitedAt: number;
  joinedAt: number | null;
}

/** The org row as the API serializes it (every column, webhook secret included) */
export function getOrg(db: StaticDb, slug: string): OrgRecord | null {
  return db.state.orgs.find((o) => o.slug === slug) ?? null;
}

export function updateLogoUrl(db: StaticDb, slug: string, logoUrl: string | null): void {
  db.update("orgs", (o) => o.slug === slug, { logoUrl });
}

export function upsertOrg(db: StaticDb, currentSlug: string, update: OrgUpdate): OrgRecord | null {
  const existing = getOrg(db, currentSlug);
  if (!existing) {
    db.insert("orgs", {
      slug: update.slug ?? currentSlug,
      name: update.name ?? currentSlug,
      defaultEnv: update.defaultEnv ?? "production",
      retentionDays: update.retentionDays ?? DEFAULT_RETENTION_DAYS,
      logoUrl: null,
      webhookSecret: null,
      createdAt: db.now(),
    });
    return getOrg(db, update.slug ?? currentSlug);
  }
  const patch: Partial<OrgRecord> = Object.fromEntries(Object.entries(update).filter(([, v]) => v !== undefined));
  db.update("orgs", (o) => o.slug === currentSlug, patch);
  return getOrg(db, update.slug ?? currentSlug);
}

/** True when the slug is used by any org, membership or user outside `excludeSlug` */
export function isOrgSlugTaken(db: StaticDb, slug: string, excludeSlug: string): boolean {
  if (slug === excludeSlug) return false;
  return db.state.orgs.some((o) => o.slug === slug)
    || db.state.members.some((m) => m.orgSlug === slug)
    || db.state.users.some((u) => u.org === slug);
}

/** Move every member, membership row and the org settings from one slug to another */
export function renameOrgEverywhere(db: StaticDb, oldSlug: string, newSlug: string): void {
  db.update("users", (u) => u.org === oldSlug, { org: newSlug });
  db.update("members", (m) => m.orgSlug === oldSlug, { orgSlug: newSlug });
  db.update("orgs", (o) => o.slug === oldSlug, { slug: newSlug });
}

/** Delete an org: its traces, settings and memberships; every member moves to a fresh private org */
export function dissolveOrg(db: StaticDb, slug: string, memberIds: string[], traceOwnerIds: string[]): void {
  deleteTracesOfUsers(db, traceOwnerIds);
  memberIds.forEach((id) => db.update("users", (u) => u.id === id, { org: privateOrgSlug(id) }));
  db.remove("members", (m) => m.orgSlug === slug);
  db.remove("orgs", (o) => o.slug === slug);
}

export function getOrCreateOwnerMembership(db: StaticDb, orgSlug: string, userId: string, email: string): MemberRecord {
  const existing = db.state.members.find((m) => m.orgSlug === orgSlug && m.userId === userId);
  if (existing) return existing;
  return db.insert("members", {
    id: randomId(), orgSlug, userId, email, role: "owner", status: "active", inviteToken: null, invitedAt: db.now(), joinedAt: db.now(),
  });
}

/** `includeInviteTokens` is for owners/admins only - the token is a bearer credential for joining the org */
export function listMembers(db: StaticDb, orgSlug: string, includeInviteTokens = false): MemberView[] {
  return db.state.members
    .filter((m) => m.orgSlug === orgSlug)
    .map((m) => {
      const user = m.userId ? db.state.users.find((u) => u.id === m.userId) : undefined;
      const email = user?.email ?? m.email;
      const pending = m.status === "pending";
      return {
        id: m.id,
        userId: m.userId,
        email,
        displayName: user?.displayName || (email.split("@")[0] ?? email),
        role: m.role,
        status: m.status,
        inviteToken: includeInviteTokens && pending ? m.inviteToken : null,
        inviteExpiresAt: pending ? m.invitedAt + INVITE_TTL_MS : null,
        invitedAt: m.invitedAt,
        joinedAt: m.joinedAt,
      };
    })
    .sort((a, b) => a.invitedAt - b.invitedAt);
}

export function findMemberByEmail(db: StaticDb, orgSlug: string, email: string): MemberRecord | null {
  const wanted = email.toLowerCase();
  return db.state.members.find((m) => m.orgSlug === orgSlug && m.email.toLowerCase() === wanted) ?? null;
}

export function findMemberById(db: StaticDb, id: string, orgSlug: string): MemberRecord | null {
  return db.state.members.find((m) => m.id === id && m.orgSlug === orgSlug) ?? null;
}

export function inviteMember(db: StaticDb, orgSlug: string, rawEmail: string, role: MemberRole): { id: string; token: string } {
  const id = randomId();
  const token = randomBase64Url(INVITE_TOKEN_BYTES);
  db.insert("members", {
    id, orgSlug, userId: null, email: rawEmail.trim().toLowerCase(), role, status: "pending", inviteToken: token, invitedAt: db.now(), joinedAt: null,
  });
  return { id, token };
}

export function findInviteByToken(db: StaticDb, token: string): MemberRecord | null {
  const cutoff = db.now() - INVITE_TTL_MS;
  return db.state.members.find((m) => m.inviteToken === token && m.status === "pending" && m.invitedAt > cutoff) ?? null;
}

export function acceptInvite(db: StaticDb, token: string, userId: string): MemberRecord | null {
  const invite = findInviteByToken(db, token);
  if (!invite) return null;
  db.update("members", (m) => m.id === invite.id, { userId, status: "active", joinedAt: db.now(), inviteToken: null });
  return invite;
}

export function updateMemberRole(db: StaticDb, id: string, orgSlug: string, role: MemberRole): void {
  db.update("members", (m) => m.id === id && m.orgSlug === orgSlug, { role });
}

export function removeMember(db: StaticDb, id: string, orgSlug: string): boolean {
  return !!db.remove("members", (m) => m.id === id && m.orgSlug === orgSlug).length;
}

export function hasPendingInvite(db: StaticDb, email: string): boolean {
  const wanted = email.toLowerCase();
  const cutoff = db.now() - INVITE_TTL_MS;
  return db.state.members.some((m) => m.email.toLowerCase() === wanted && m.status === "pending" && m.invitedAt > cutoff);
}

/** True when someone other than `userId` is an active owner of the org */
export function hasOtherActiveOwner(db: StaticDb, orgSlug: string, userId: string): boolean {
  return db.state.members.some((m) => m.orgSlug === orgSlug && m.role === "owner" && m.status === "active" && m.userId !== userId);
}
