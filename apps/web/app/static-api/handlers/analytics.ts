import type { AuthedContext, RequestContext, Route } from "../router";
import { fail, STATUS } from "../http";
import { getStats, recordPageview, touchPing, type AnalyticsStats } from "../repo/analytics";
import { bodyOf, NO_CONTENT, stringField } from "./common";
import { isInstanceAdmin } from "./users";

// Port of apps/api/src/controllers/analytics.controller.ts - page views of this browser only

const MAX_PATH = 200;
const MAX_ID = 64;

function ping(ctx: RequestContext): undefined {
  const body = bodyOf(ctx);
  const path = stringField(body, "path");
  const visitorId = stringField(body, "visitorId");
  const sessionId = stringField(body, "sessionId");
  if (!path || !visitorId || !sessionId) return fail(STATUS.badRequest, "path, visitorId, sessionId are required");
  touchPing(ctx.db, sessionId.slice(0, MAX_ID), path.slice(0, MAX_PATH));
  if (body["view"]) recordPageview(ctx.db, path.slice(0, MAX_PATH), visitorId.slice(0, MAX_ID), sessionId.slice(0, MAX_ID));
  return NO_CONTENT;
}

function stats(ctx: AuthedContext): AnalyticsStats {
  if (!isInstanceAdmin(ctx.user.email)) fail(STATUS.forbidden, "Forbidden");
  return getStats(ctx.db, ctx.query.get("range") ?? "24h");
}

export const analyticsRoutes: Route[] = [
  { method: "POST", path: "/analytics/ping", public: true, handler: ping },
  { method: "GET", path: "/analytics/stats", handler: stats },
];
