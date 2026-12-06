import { defineConfig } from "vitepress";

const repo = "https://github.com/wgorzawski/llm-lens";

export default defineConfig({
  title: "LLM Lens",
  description: "Self-hosted observability for LLM calls",
  // Served next to the landing page: https://wgorzawski.github.io/llm-lens/docs/
  base: "/llm-lens/docs/",
  cleanUrls: true,
  lastUpdated: true,
  // The landing page is dark-only; match it.
  appearance: "force-dark",
  head: [
    ["link", { rel: "icon", type: "image/svg+xml", href: "/llm-lens/docs/logo.svg" }],
    ["link", { rel: "preconnect", href: "https://fonts.googleapis.com" }],
    ["link", { rel: "preconnect", href: "https://fonts.gstatic.com", crossorigin: "" }],
    [
      "link",
      {
        rel: "stylesheet",
        href: "https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&family=JetBrains+Mono:wght@400;500&display=swap",
      },
    ],
  ],
  themeConfig: {
    logo: "/logo.svg",
    nav: [
      { text: "Guide", link: "/guide/quick-start" },
      { text: "Self-hosting", link: "/self-hosting/deployment" },
      { text: "REST API", link: "/reference/rest-api" },
      { text: "Live demo", link: "https://wgorzawski.github.io/llm-lens/demo/" },
      { text: "Website", link: "https://wgorzawski.github.io/llm-lens/" },
    ],
    sidebar: [
      {
        text: "Guide",
        items: [
          { text: "Quick start", link: "/guide/quick-start" },
          { text: "Instrumentation", link: "/guide/instrumentation" },
          { text: "Providers & pricing", link: "/guide/providers" },
          { text: "Organizations, roles & API keys", link: "/guide/teams" },
          { text: "Alerts & integrations", link: "/guide/alerts" },
        ],
      },
      {
        text: "Self-hosting",
        items: [
          { text: "Deployment", link: "/self-hosting/deployment" },
          { text: "Configuration", link: "/self-hosting/configuration" },
        ],
      },
      {
        text: "Reference",
        items: [{ text: "REST API", link: "/reference/rest-api" }],
      },
    ],
    socialLinks: [{ icon: "github", link: repo }],
    editLink: { pattern: `${repo}/edit/master/apps/docs/:path` },
    search: { provider: "local" },
    footer: { message: "MIT licensed" },
  },
});
