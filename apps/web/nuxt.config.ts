import { fileURLToPath } from "node:url";

// NUXT_PUBLIC_STATIC_DEMO=true builds the static demo for GitHub Pages (`pnpm demo:static`):
// a client-only app whose API is the in-browser backend in app/static-api, with the demo
// data from .demo-snapshot/ (scripts/build-demo-snapshot.ts). Regular builds leave both out.
const staticDemo = process.env.NUXT_PUBLIC_STATIC_DEMO === "true";
const baseURL = process.env.NUXT_APP_BASE_URL ?? "/";

const staticDemoConfig = staticDemo
  ? {
      ssr: false,
      nitro: {
        output: { dir: process.env.STATIC_DEMO_OUTPUT_DIR ?? ".output-demo" },
        publicAssets: [{ dir: fileURLToPath(new URL("./.demo-snapshot", import.meta.url)), maxAge: 0 }],
      },
    }
  : {};

export default defineNuxtConfig({
  ...staticDemoConfig,
  compatibilityDate: "2026-05-14",
  devtools: { enabled: true },
  modules: ["@unocss/nuxt", "@vueuse/nuxt", "@nuxt/eslint", "@nuxt/hints"],
  typescript: { strict: true },
  css: ["~/assets/css/tokens.css", "~/assets/css/settings.css", "~/assets/css/traces.css", "~/assets/css/dashboard.css"],
  app: {
    head: {
      link: [
        { rel: "icon", type: "image/svg+xml", href: `${baseURL}favicon.svg` },
        { rel: "preconnect", href: "https://fonts.googleapis.com" },
        { rel: "preconnect", href: "https://fonts.gstatic.com", crossorigin: "" },
        {
          rel: "stylesheet",
          href: "https://fonts.googleapis.com/css2?family=Geist:wght@400;500;600&family=Geist+Mono:wght@400;500&display=swap",
        },
      ],
    },
  },
  vite: {
    // dead-code-eliminates the static backend (a dynamic import) from regular builds
    define: { __STATIC_DEMO__: JSON.stringify(staticDemo) },
  },
  runtimeConfig: {
    // NUXT_API_BASE_SERVER: how the web server itself reaches the API during server-side
    // rendering, when that differs from the browser's URL (e.g. http://api:3001/api in Docker).
    apiBaseServer: "",
    public: {
      apiBase: process.env.NUXT_PUBLIC_API_BASE ?? "http://localhost:3001/api",
      demoMode: process.env.NUXT_PUBLIC_DEMO_MODE === "true",
      staticDemo,
      // NUXT_PUBLIC_REGISTRATION_ENABLED=false hides sign-up links (the API enforces it)
      registrationEnabled: process.env.NUXT_PUBLIC_REGISTRATION_ENABLED !== "false",
    },
  },
});
