import { issueServiceToken } from "./auth-tokens";
import type { FastifyInstance } from "fastify";
import { insertTrace } from "../db/repository";
import { findUserById, updatePreferences } from "../db/users.repository";
import { DEMO_SEED_VERSION, seedDemoData } from "../demo/seed-data";
import { ensureDemoAccount } from "./demo-account";

// Runs once at startup when DEMO_SEED=true: creates the demo account and seeds it
// (unless it already carries the current DEMO_SEED_VERSION). Used by
// apps/web/scripts/build-demo-snapshot.ts on a throwaway database.
export async function seedDemoAccount(server: FastifyInstance): Promise<void> {
  const demo = await ensureDemoAccount();
  const user = await findUserById(demo.id);
  const seededVersion = (JSON.parse(user?.preferences ?? "{}") as { demoSeedVersion?: number }).demoSeedVersion;
  if (seededVersion === DEMO_SEED_VERSION) return;

  const token = issueServiceToken(server, demo);
  await seedDemoData({
    api: async (method, path, body) => {
      const res = await server.inject({
        method: method as "GET" | "POST" | "PATCH" | "DELETE",
        url: `/api${path}`,
        headers: { authorization: `Bearer ${token}` },
        ...(body === undefined ? {} : { payload: body as object }),
      });
      if (res.statusCode >= 400) throw new Error(`${method} ${path} -> ${res.statusCode}: ${res.body}`);
      return res.body ? res.json() : null;
    },
    insertTrace: async (trace, replayOf) => {
      await insertTrace(trace, demo.id, replayOf);
    },
  });
  await updatePreferences(demo.id, { demoSeedVersion: DEMO_SEED_VERSION });
  server.log.info({ version: DEMO_SEED_VERSION }, "demo account seeded");
}
