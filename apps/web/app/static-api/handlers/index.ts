import type { Route } from "../router";
import { analyticsRoutes } from "./analytics";
import { authRoutes } from "./auth";
import { exportRoutes } from "./export";
import { keyRoutes } from "./keys";
import { orgRoutes } from "./orgs";
import { sessionRoutes } from "./sessions";
import { traceRoutes } from "./traces";
import { userRoutes } from "./users";

/** Every endpoint of the API (apps/api/src/controllers), served from the browser */
export const routes: Route[] = [
  ...traceRoutes,
  ...authRoutes,
  ...keyRoutes,
  ...userRoutes,
  ...sessionRoutes,
  ...orgRoutes,
  ...exportRoutes,
  ...analyticsRoutes,
];
