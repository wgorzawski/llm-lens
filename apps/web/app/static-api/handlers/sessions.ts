import type { AuthedContext, Route } from "../router";
import type { SessionRecord } from "../records";
import { fail, STATUS } from "../http";
import { deleteSession, listSessions } from "../repo/sessions";
import { NO_CONTENT, param } from "./common";

// Port of apps/api/src/controllers/sessions.controller.ts

function list(ctx: AuthedContext): Array<SessionRecord & { current: boolean }> {
  return listSessions(ctx.db, ctx.user.userId).map((s) => ({ ...s, current: s.id === ctx.user.sid }));
}

/** Signs out the session the request was made with */
function revokeCurrent(ctx: AuthedContext): undefined {
  if (ctx.user.sid) deleteSession(ctx.db, ctx.user.sid, ctx.user.userId);
  return NO_CONTENT;
}

function revoke(ctx: AuthedContext): undefined {
  if (!deleteSession(ctx.db, param(ctx, "id"), ctx.user.userId)) fail(STATUS.notFound, "Session not found");
  return NO_CONTENT;
}

export const sessionRoutes: Route[] = [
  { method: "GET", path: "/sessions", handler: list },
  { method: "DELETE", path: "/sessions/current", handler: revokeCurrent },
  { method: "DELETE", path: "/sessions/:id", handler: revoke },
];
