import type { AuthedContext } from "../router";
import type { UserRecord } from "../records";
import { fail, STATUS } from "../http";
import { findUserById } from "../repo/users";

/** The JSON body as an object; the API answers non-object bodies like an empty one */
export function bodyOf(ctx: { body: unknown }): Record<string, unknown> {
  const body = ctx.body;
  return body !== null && typeof body === "object" && !Array.isArray(body) && !(body instanceof FormData)
    ? (body as Record<string, unknown>)
    : {};
}

export function stringField(body: Record<string, unknown>, key: string): string | undefined {
  const value = body[key];
  return typeof value === "string" ? value : undefined;
}

export function requireUser(ctx: AuthedContext): UserRecord {
  return findUserById(ctx.db, ctx.user.userId) ?? fail(STATUS.notFound, "User not found");
}

/** Mirrors Fastify's `reply.status(204).send()`: the client receives no body */
export const NO_CONTENT = undefined;

/** A path parameter of the matched route (always present once the route matched) */
export function param(ctx: { params: Record<string, string> }, name: string): string {
  const value = ctx.params[name];
  if (value === undefined) throw new Error(`Route has no :${name} parameter`);
  return value;
}
