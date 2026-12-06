import type { AuthedContext, RequestContext, Route } from "../router";
import type { MemberRole, OrgRecord } from "../records";
import { fail, STATUS } from "../http";
import { DEFAULT_RETENTION_DAYS, INVITE_TTL_MS, LEGACY_PERSONAL_ORG, PRIVATE_ORG_PREFIX } from "../constants";
import { getDashboardV2, type DashboardV2 } from "../repo/dashboard";
import {
  acceptInvite, dissolveOrg, findInviteByToken, findMemberByEmail, findMemberById, getOrCreateOwnerMembership, getOrg,
  hasOtherActiveOwner, inviteMember, isOrgSlugTaken, listMembers, removeMember, renameOrgEverywhere, updateLogoUrl,
  updateMemberRole, upsertOrg, MEMBER_ROLES, type MemberView, type OrgUpdate,
} from "../repo/orgs";
import { deleteAllOrgTraces } from "../repo/traces";
import { listOrgUserIds, privateOrgSlug, updateUser, visibleUserIds } from "../repo/users";
import { roleOf } from "../services/roles";
import { fileFromBody, imageToDataUrl } from "../services/uploads";
import { bodyOf, NO_CONTENT, param, requireUser, stringField } from "./common";

// Port of apps/api/src/controllers/orgs.controller.ts. Logos are kept as data: URLs.

/** Slug rule: 3-40 lowercase letters, digits or dashes - matches "acme-labs", rejects "Acme Labs" or "ab"
 *  https://regex101.com/?regex=%5E%5Ba-z0-9-%5D%7B3%2C40%7D%24&testString=acme-labs */
const SLUG_RE = /^[a-z0-9-]{3,40}$/;
const MAX_NAME_LENGTH = 100;
const MAX_RETENTION_DAYS = 3650;
const MEMBER_NOT_FOUND = "Member not found";
const INVITE_NOT_FOUND = "Invite not found or already used";

type OrgView = Omit<OrgRecord, "webhookSecret" | "createdAt"> & Partial<Pick<OrgRecord, "webhookSecret" | "createdAt">>;

function canSeeInviteTokens(ctx: AuthedContext): boolean {
  const role = roleOf(ctx.db, ctx.user.userId);
  return role === "owner" || role === "admin";
}

function getMine(ctx: AuthedContext): OrgView & { role: MemberRole } {
  const user = requireUser(ctx);
  const org: OrgView = getOrg(ctx.db, user.org)
    ?? { slug: user.org, name: user.org, defaultEnv: "production", retentionDays: DEFAULT_RETENTION_DAYS, logoUrl: null };
  return { ...org, role: roleOf(ctx.db, user.id) };
}

function getStats(ctx: AuthedContext): DashboardV2 {
  const user = requireUser(ctx);
  return getDashboardV2(ctx.db, user.id, ctx.query.get("range") ?? undefined);
}

function newSlugOf(ctx: AuthedContext, currentSlug: string, slug: unknown): string | undefined {
  if (slug === undefined) return undefined;
  if (typeof slug !== "string") return fail(STATUS.badRequest, "Slug must be a string");
  const trimmed = slug.trim();
  if (trimmed === currentSlug) return undefined;
  if (!SLUG_RE.test(trimmed) || trimmed === LEGACY_PERSONAL_ORG || trimmed.startsWith(PRIVATE_ORG_PREFIX)) {
    return fail(STATUS.badRequest, "Slug must be 3-40 characters: lowercase letters, digits and dashes");
  }
  if (isOrgSlugTaken(ctx.db, trimmed, currentSlug)) return fail(STATUS.conflict, "Slug is already taken");
  return trimmed;
}

function orgUpdateOf(body: Record<string, unknown>): OrgUpdate {
  const { name, defaultEnv, retentionDays } = body;
  if (name !== undefined && (typeof name !== "string" || !name.trim() || name.length > MAX_NAME_LENGTH)) fail(STATUS.badRequest, "Invalid name");
  if (defaultEnv !== undefined && (typeof defaultEnv !== "string" || defaultEnv.length > MAX_NAME_LENGTH)) fail(STATUS.badRequest, "Invalid defaultEnv");
  const validRetention = Number.isInteger(retentionDays) && Number(retentionDays) >= 0 && Number(retentionDays) <= MAX_RETENTION_DAYS;
  if (retentionDays !== undefined && !validRetention) fail(STATUS.badRequest, "retentionDays must be a whole number of days (0 = keep forever)");
  return Object.fromEntries(Object.entries({ name, defaultEnv, retentionDays }).filter(([, v]) => v !== undefined));
}

function updateMine(ctx: AuthedContext): OrgRecord | null {
  const user = requireUser(ctx);
  const body = bodyOf(ctx);
  const newSlug = newSlugOf(ctx, user.org, body["slug"]);
  const update = orgUpdateOf(body);

  // the caller must keep a membership row after the rename
  if (newSlug) getOrCreateOwnerMembership(ctx.db, user.org, user.id, user.email);
  upsertOrg(ctx.db, user.org, update);
  if (!newSlug) return getOrg(ctx.db, user.org);
  renameOrgEverywhere(ctx.db, user.org, newSlug);
  return getOrg(ctx.db, newSlug);
}

async function uploadLogo(ctx: AuthedContext): Promise<{ logoUrl: string }> {
  const user = requireUser(ctx);
  const logoUrl = await imageToDataUrl(fileFromBody(ctx.body));
  updateLogoUrl(ctx.db, user.org, logoUrl);
  return { logoUrl };
}

function deleteLogo(ctx: AuthedContext): undefined {
  updateLogoUrl(ctx.db, requireUser(ctx).org, null);
  return NO_CONTENT;
}

function transferOwnership(ctx: AuthedContext): { ok: true } {
  const user = requireUser(ctx);
  const email = stringField(bodyOf(ctx), "email")?.trim().toLowerCase();
  if (!email) return fail(STATUS.badRequest, "Email is required");
  if (email === user.email.toLowerCase()) fail(STATUS.badRequest, "Cannot transfer to yourself");

  const newOwner = findMemberByEmail(ctx.db, user.org, email);
  if (newOwner?.status !== "active") return fail(STATUS.notFound, "No active member found with that email");

  getOrCreateOwnerMembership(ctx.db, user.org, user.id, user.email);
  const currentMember = findMemberByEmail(ctx.db, user.org, user.email);
  if (currentMember) updateMemberRole(ctx.db, currentMember.id, user.org, "admin");
  updateMemberRole(ctx.db, newOwner.id, user.org, "owner");
  return { ok: true };
}

function wipeTraces(ctx: AuthedContext): { deleted: number } {
  const user = requireUser(ctx);
  return { deleted: deleteAllOrgTraces(ctx.db, user.id) };
}

function deleteOrganization(ctx: AuthedContext): undefined {
  const user = requireUser(ctx);
  dissolveOrg(ctx.db, user.org, listOrgUserIds(ctx.db, user.org), visibleUserIds(ctx.db, user.id));
  return NO_CONTENT;
}

function listMine(ctx: AuthedContext): MemberView[] {
  const user = requireUser(ctx);
  getOrCreateOwnerMembership(ctx.db, user.org, user.id, user.email);
  return listMembers(ctx.db, user.org, canSeeInviteTokens(ctx));
}

function roleOfBody(ctx: AuthedContext): MemberRole {
  const role = bodyOf(ctx)["role"];
  return MEMBER_ROLES.find((r) => r === role) ?? fail(STATUS.badRequest, "Invalid role");
}

function invite(ctx: AuthedContext): { id: string; token: string; inviteUrl: string } {
  const user = requireUser(ctx);
  const email = stringField(bodyOf(ctx), "email")?.trim().toLowerCase();
  if (!email) return fail(STATUS.badRequest, "Email is required");
  const role = roleOfBody(ctx);
  if (role === "owner") fail(STATUS.badRequest, "Cannot invite as owner");

  getOrCreateOwnerMembership(ctx.db, user.org, user.id, user.email);
  const existing = findMemberByEmail(ctx.db, user.org, email);
  const expired = existing?.status === "pending" && existing.invitedAt + INVITE_TTL_MS <= ctx.db.now();
  if (existing && expired) removeMember(ctx.db, existing.id, user.org); // expired invite - replace it
  else if (existing) fail(STATUS.conflict, "This person is already a member or has a pending invite");

  const { id, token } = inviteMember(ctx.db, user.org, email, role);
  return { id, token, inviteUrl: `${ctx.appUrl}/invite/${token}` };
}

function changeRole(ctx: AuthedContext): MemberView[] {
  const user = requireUser(ctx);
  const role = roleOfBody(ctx);
  if (role === "owner") fail(STATUS.badRequest, "Use \"Transfer ownership\" to make someone the owner");
  const member = findMemberById(ctx.db, param(ctx, "id"), user.org) ?? fail(STATUS.notFound, MEMBER_NOT_FOUND);
  if (member.userId === user.id) fail(STATUS.badRequest, "Cannot change your own role");
  if (member.role === "owner") fail(STATUS.forbidden, "The owner's role can't be changed");
  updateMemberRole(ctx.db, member.id, user.org, role);
  return listMembers(ctx.db, user.org, canSeeInviteTokens(ctx));
}

function kick(ctx: AuthedContext): undefined {
  const user = requireUser(ctx);
  const member = findMemberById(ctx.db, param(ctx, "id"), user.org) ?? fail(STATUS.notFound, MEMBER_NOT_FOUND);
  if (member.userId === user.id) fail(STATUS.badRequest, "Cannot remove yourself");
  if (member.role === "owner") fail(STATUS.forbidden, "The owner can't be removed");
  removeMember(ctx.db, member.id, user.org);
  // a private org of their own - "personal" would be shared with every other removed member
  if (member.userId && member.status === "active") updateUser(ctx.db, member.userId, { org: privateOrgSlug(member.userId) });
  return NO_CONTENT;
}

function previewInvite(ctx: RequestContext): { orgSlug: string; orgName: string; email: string; role: MemberRole } {
  const invitation = findInviteByToken(ctx.db, param(ctx, "token")) ?? fail(STATUS.notFound, INVITE_NOT_FOUND);
  const org = getOrg(ctx.db, invitation.orgSlug);
  return { orgSlug: invitation.orgSlug, orgName: org?.name ?? invitation.orgSlug, email: invitation.email, role: invitation.role };
}

function accept(ctx: AuthedContext): OrgRecord | null {
  const user = requireUser(ctx);
  const token = param(ctx, "token");
  const invitation = findInviteByToken(ctx.db, token) ?? fail(STATUS.notFound, INVITE_NOT_FOUND);
  if (invitation.email.toLowerCase() !== user.email.toLowerCase()) fail(STATUS.forbidden, "This invite was sent to a different email address");

  // leaving an org that still has other people in it would orphan them without an owner
  const leavingOwner = user.org !== invitation.orgSlug && roleOf(ctx.db, user.id) === "owner";
  const others = listOrgUserIds(ctx.db, user.org).filter((id) => id !== user.id);
  if (leavingOwner && others.length && !hasOtherActiveOwner(ctx.db, user.org, user.id)) {
    fail(STATUS.conflict, "You are the only owner of an organization that has other members - transfer ownership or delete it before joining another one");
  }
  acceptInvite(ctx.db, token, user.id);
  updateUser(ctx.db, user.id, { org: invitation.orgSlug });
  return getOrg(ctx.db, invitation.orgSlug);
}

const ORG = "/orgs/me";
const MEMBER = `${ORG}/members/:id`;

export const orgRoutes: Route[] = [
  { method: "GET", path: ORG, handler: getMine },
  { method: "GET", path: `${ORG}/stats`, handler: getStats },
  { method: "PATCH", path: ORG, handler: updateMine },
  { method: "POST", path: `${ORG}/logo`, handler: uploadLogo },
  { method: "DELETE", path: `${ORG}/logo`, handler: deleteLogo },
  { method: "PATCH", path: `${ORG}/owner`, handler: transferOwnership },
  { method: "DELETE", path: `${ORG}/traces`, handler: wipeTraces },
  { method: "DELETE", path: ORG, handler: deleteOrganization },
  { method: "GET", path: `${ORG}/members`, handler: listMine },
  { method: "POST", path: `${ORG}/members/invite`, handler: invite },
  { method: "PATCH", path: MEMBER, handler: changeRole },
  { method: "DELETE", path: MEMBER, handler: kick },
  { method: "GET", path: "/orgs/invites/:token", public: true, handler: previewInvite },
  { method: "POST", path: "/orgs/invites/:token/accept", handler: accept },
];
