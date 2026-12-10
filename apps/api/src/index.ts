import { initDb, db, users } from "./db/index";
import { initAlertState, checkUserAlerts, checkUserDigests, ALERT_CHECK_INTERVAL_MS } from "./services/alerts";
import { enforceRetention } from "./services/retention";
import { seedDemoAccount } from "./services/demo-maintenance";
import { loadPricingOverrides } from "./services/instance";
import { runBackupIfDue, backupsEnabled } from "./services/backup";
import { UPLOADS_DIR } from "./services/uploads";
import { createApp } from "./app";
import { RETENTION_CHECK_INTERVAL_MS, BACKUP_CHECK_INTERVAL_MS } from "./constants";
import { mkdirSync } from "node:fs";

const server = await createApp({ logger: true, jwtSecret: requireJwtSecret() });

function requireJwtSecret(): string {
  const jwtSecret = process.env["JWT_SECRET"];
  if (!jwtSecret) throw new Error("JWT_SECRET environment variable is required");
  return jwtSecret;
}

// Finish in-flight requests before exiting on deploys / restarts (PM2, Docker send SIGTERM/SIGINT)
for (const signal of ["SIGTERM", "SIGINT"] as const) {
  process.once(signal, () => {
    server.log.info({ signal }, "shutting down");
    const force = setTimeout(() => process.exit(0), 10_000);
    force.unref();
    void server.close().then(() => process.exit(0));
  });
}

mkdirSync(UPLOADS_DIR, { recursive: true });
await initDb();
await initAlertState();
loadPricingOverrides(server.log);

try {
  await server.listen({ port: parseInt(process.env["PORT"] ?? "3001"), host: "::" });
} catch (err) {
  server.log.error(err);
  process.exit(1);
}

// DEMO_SEED=true fills the demo account once at startup (used by apps/web/scripts/build-demo-snapshot.ts);
// it seeds through the API's own routes, hence after listen.
if (process.env["DEMO_SEED"] === "true") {
  void seedDemoAccount(server).catch((err) => server.log.error(err));
}

void enforceRetention(0).catch((err) => server.log.error(err));
setInterval(() => {
  void enforceRetention(0).catch((err) => server.log.error(err));
}, RETENTION_CHECK_INTERVAL_MS);

// Threshold alerts and digests (Settings -> Notifications).
const checkAlerts = async () => {
  const all = await db.select({ id: users.id, email: users.email, org: users.org, preferences: users.preferences, timezone: users.timezone }).from(users);
  for (const user of all) {
    await checkUserAlerts(user).catch((err) => server.log.error({ err, userId: user.id }, "alert check failed"));
    await checkUserDigests(user).catch((err) => server.log.error({ err, userId: user.id }, "digest failed"));
  }
};
setInterval(() => void checkAlerts().catch((err) => server.log.error({ err }, "alert loop failed")), ALERT_CHECK_INTERVAL_MS);

// Daily database snapshot (only when BACKUP_DIR is set) - checked hourly, made once a day.
if (backupsEnabled) {
  const backup = () =>
    runBackupIfDue()
      .then((file) => file && server.log.info({ file }, "database backup written"))
      .catch((err) => server.log.error({ err }, "database backup failed"));
  void backup();
  setInterval(() => void backup(), BACKUP_CHECK_INTERVAL_MS);
}
