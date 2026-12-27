import { defineConfig } from "vitest/config";

// Unit tests of the web app's plain TypeScript: the static demo's in-browser
// backend (app/static-api) and testable helpers/composables under app/.
export default defineConfig({
  test: {
    include: ["app/**/*.test.ts"],
    environment: "node",
  },
});
