import { defineConfig } from "vitest/config";

// Unit tests of the static demo's in-browser backend (app/static-api). It is plain
// TypeScript with no Nuxt auto-imports, so it runs in Node without the Nuxt test utils.
export default defineConfig({
  test: {
    include: ["app/static-api/**/*.test.ts"],
    environment: "node",
  },
});
