import { defineConfig } from "vitest/config";

// Unit tests of the web app's plain TypeScript: the static demo's in-browser
// backend (app/static-api) and the helpers in app/utils. They have no Nuxt
// auto-imports, so they run in Node without the Nuxt test utils.
export default defineConfig({
  test: {
    include: ["app/**/*.test.ts"],
    environment: "node",
  },
});
