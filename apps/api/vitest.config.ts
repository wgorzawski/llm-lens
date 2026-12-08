import { defineConfig } from "vitest/config";

// Unit tests for the API's pure helpers. They need no database and no running
// server, so they stay fast enough to run on every push.
export default defineConfig({
  test: {
    include: ["src/**/*.test.ts"],
    environment: "node",
  },
});
