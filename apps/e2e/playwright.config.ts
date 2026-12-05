import { defineConfig, devices } from "@playwright/test";
import path from "path";

const BASE_URL = process.env.E2E_BASE_URL ?? "http://localhost:3002";
const API_URL = process.env.E2E_API_URL ?? "http://localhost:3001";

// E2E_WEB_DEV=1 serves the web app with `nuxt dev` (handy for debugging); by default
// it is a production build, which is far faster than compiling every route on demand.
const WEB_DEV = process.env.E2E_WEB_DEV === "1";
const WEB_PORT = new URL(BASE_URL).port || "3002";
// E2E_WEB_PREBUILT=1 skips `nuxt build` and serves an existing apps/web/.output (used by CI).
const WEB_PREBUILT = process.env.E2E_WEB_PREBUILT === "1";
const WORKERS = Number(process.env.E2E_WORKERS ?? 4);

export default defineConfig({
  testDir: "./tests",
  fullyParallel: true,
  retries: process.env.CI ? 1 : 0,
  workers: WORKERS,
  reporter: [["list"], ["html", { outputFolder: "playwright-report", open: "never" }]],
  use: {
    baseURL: BASE_URL,
    screenshot: "only-on-failure",
    video: process.env.CI ? "retain-on-failure" : "off",
    trace: process.env.CI ? "retain-on-failure" : "on-first-retry",
    acceptDownloads: true,
  },
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"] },
    },
  ],
  webServer: [
    {
      command: "pnpm exec tsx src/index.ts",
      url: `${API_URL}/health`,
      reuseExistingServer: true,
      cwd: path.resolve(__dirname, "../api"),
      timeout: 30_000,
      env: {
        JWT_SECRET: process.env["JWT_SECRET"] ?? "e2e-test-secret",
        DATABASE_URL: process.env["E2E_DATABASE_URL"] ?? "file:./test-smoke.db",
        AUTH_RATE_LIMIT_MAX: "1000",
        FRONTEND_URL: BASE_URL,
      },
    },
    {
      command: WEB_DEV
        ? `pnpm exec nuxt dev --port ${WEB_PORT}`
        : WEB_PREBUILT
          ? 'test -f .output/server/index.mjs && node .output/server/index.mjs || (echo "E2E_WEB_PREBUILT=1: run nuxt build first" >&2; exit 1)'
          : "pnpm exec nuxt build && node .output/server/index.mjs",
      url: BASE_URL,
      reuseExistingServer: true,
      cwd: path.resolve(__dirname, "../web"),
      timeout: 180_000,
      env: {
        NUXT_PUBLIC_API_BASE: `${API_URL}/api`,
        NUXT_IGNORE_LOCK: "1",
        PORT: WEB_PORT,
        NITRO_PORT: WEB_PORT,
      },
    },
  ],
});

export { BASE_URL, API_URL };
