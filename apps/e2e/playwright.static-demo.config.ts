import { defineConfig, devices } from "@playwright/test";
import path from "path";

// Smoke test of the static demo (GitHub Pages build, no API server). Build it first with
// `pnpm demo:static`; this serves apps/web/.output-demo/public under /llm-lens/demo/ the
// way GitHub Pages does.
const PORT = Number(process.env.E2E_STATIC_DEMO_PORT ?? 4174);
const ORIGIN = `http://localhost:${PORT}`;

export default defineConfig({
  testDir: "./static-demo",
  retries: process.env.CI ? 1 : 0,
  workers: 1,
  reporter: [["list"], ["html", { outputFolder: "playwright-report", open: "never" }]],
  use: {
    baseURL: `${ORIGIN}/llm-lens/demo/`,
    screenshot: "only-on-failure",
    trace: process.env.CI ? "retain-on-failure" : "on-first-retry",
    acceptDownloads: true,
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: {
    command: `pnpm exec tsx scripts/serve-static-demo.ts --port ${PORT}`,
    url: `${ORIGIN}/llm-lens/demo/`,
    reuseExistingServer: !process.env.CI,
    cwd: path.resolve(__dirname, "../web"),
    timeout: 30_000,
  },
});
