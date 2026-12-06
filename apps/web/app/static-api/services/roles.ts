import type { StaticDb } from "../db";
import type { MemberRole } from "../records";
import { LEGACY_PERSONAL_ORG } from "../constants";
import { findUserById, privateOrgSlug } from "../repo/users";

// Port of apps/api/src/services/roles.ts: viewer < member < admin < owner.

const RANK = { viewer: 0, member: 1, admin: 2, owner: 3 } as const satisfies Record<MemberRole, number>;

/** Routes are written like the API's route URLs, without the /api prefix */
const MIN_ROLE = {
  "POST /traces/openai": "member",
  "POST /traces/anthropic": "member",
  "POST /traces/vercel-ai": "member",
  "POST /traces/:provider": "member",
  "PATCH /traces/:id": "member",
  "POST /traces/:id/replay": "member",
  "POST /traces/:id/notes": "member",
  "DELETE /traces/:id": "admin",
  "DELETE /traces": "admin",
  "POST /keys": "member",
  "PATCH /keys/:id": "member",
  "DELETE /keys/:id": "member",
  "POST /keys/:id/rotate": "member",
  "POST /keys/webhook-secret/rotate": "admin",
  "POST /keys/webhook-secret/reveal": "admin",
  "PATCH /orgs/me": "admin",
  "POST /orgs/me/logo": "admin",
  "DELETE /orgs/me/logo": "admin",
  "POST /orgs/me/members/invite": "admin",
  "PATCH /orgs/me/members/:id": "admin",
  "DELETE /orgs/me/members/:id": "admin",
  "PATCH /orgs/me/owner": "owner",
  "DELETE /orgs/me/traces": "owner",
  "DELETE /orgs/me": "owner",
} as const satisfies Record<string, MemberRole>;

function isRole(value: string): value is MemberRole {
  return Object.prototype.hasOwnProperty.call(RANK, value);
}

/**
 * The user's role in their current organization. Without a membership row only the creator
 * of the org is an owner; everybody else gets the least privileged role.
 */
export function roleOf(db: StaticDb, userId: string): MemberRole {
  const user = findUserById(db, userId);
  if (!user) return "viewer";
  const row = db.state.members.find((m) => m.orgSlug === user.org && m.userId === userId && m.status === "active");
  if (row && isRole(row.role)) return row.role;

  if (user.org === LEGACY_PERSONAL_ORG || user.org === privateOrgSlug(userId)) return "owner";
  const hasOwner = db.state.members.some((m) => m.orgSlug === user.org && m.role === "owner" && m.status === "active");
  if (hasOwner) return "viewer";
  const oldest = db.state.users
    .filter((u) => u.org === user.org)
    .sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id))[0];
  return oldest?.id === userId ? "owner" : "viewer";
}

/** Error message when the user's role is too low for the route, null when allowed */
export function checkRole(db: StaticDb, userId: string, method: string, route: string): string | null {
  const key = `${method} ${route}`;
  if (!Object.prototype.hasOwnProperty.call(MIN_ROLE, key)) return null;
  const needed = MIN_ROLE[key as keyof typeof MIN_ROLE];
  const role = roleOf(db, userId);
  return RANK[role] >= RANK[needed] ? null : `Your role (${role}) can't do this - it needs ${needed} or higher`;
}
