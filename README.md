# LLM Lens

[![CI](https://github.com/wgorzawski/llm-lens/actions/workflows/ci.yml/badge.svg)](https://github.com/wgorzawski/llm-lens/actions/workflows/ci.yml)

Self-hosted observability for LLM calls: every prompt, response, error, token and dollar your app spends, in one place. Supports 16 providers (OpenAI, Anthropic, Groq, Gemini, Mistral, DeepSeek, xAI, OpenRouter, Ollama, LM Studio and more) and normalizes them into a unified format for inspection, search, diffing and alerting.

**[→ llm-lens landing page](https://wgorzawski.github.io/llm-lens/)** · **[→ Documentation](https://wgorzawski.github.io/llm-lens/docs/)** · **[→ Live demo](https://wgorzawski.github.io/llm-lens/demo/)**

![LLM Lens: trace list, trace detail and dashboard](docs/screens/demo.gif)

## Quick start

**1. Run LLM Lens** (one Docker image, SQLite inside, nothing else to set up):

```bash
mkdir llm-lens && cd llm-lens
curl -fsSLO https://raw.githubusercontent.com/wgorzawski/llm-lens/master/docker-compose.yml
curl -fsSL https://raw.githubusercontent.com/wgorzawski/llm-lens/master/.env.docker.example -o .env
sed -i.bak "s/^JWT_SECRET=$/JWT_SECRET=$(openssl rand -hex 32)/" .env
docker compose up -d
```

Open [http://localhost:3000](http://localhost:3000), create the first account (it becomes the owner) and create an API key in **API keys**.

**2. Wrap your client** (your call sites stay the same):

```bash
npm i @llm-lens/instrument
```

```ts
import OpenAI from "openai";
import { instrumentOpenAI } from "@llm-lens/instrument";

const openai = instrumentOpenAI(new OpenAI(), {
  apiUrl: "http://localhost:3001",
  apiKey: process.env.LLM_LENS_API_KEY!,
});
```

**3. Make a call.** It shows up in LLM Lens with the prompt, response, tokens, cost and latency. Anthropic, Groq, Ollama and the other providers work the same way, see the [instrumentation guide](https://wgorzawski.github.io/llm-lens/docs/guide/instrumentation). From other languages, send traces to the [REST API](https://wgorzawski.github.io/llm-lens/docs/reference/rest-api).

## Why LLM Lens?

There are bigger LLM observability platforms (Langfuse, Helicone, LangSmith and others), and if you need evals, prompt management or a hosted cloud, look at them. LLM Lens aims to be the smallest useful one:

- **One container, one SQLite file.** No Postgres, ClickHouse, Redis or object storage to run. Backups are a file copy, and it runs fine on a small VPS or a home server.
- **Your data stays with you.** Fully self-hosted, no telemetry and no cloud account. Invite-only sign-ups and PII masking are built in.
- **Not a proxy.** The SDK reports calls in the background, so LLM Lens never sits between your app and the provider. If it is down, your app does not notice.
- **Built for reading traces.** Chat-style threads, tool calls, a side-by-side diff of two calls and replay against another model.

## Screenshots

### Trace list
![Trace list](docs/screens/traces-list.png)

### Trace detail
![Trace detail](docs/screens/trace-detail.png)

### Dashboard
![Dashboard](docs/screens/dashboard.png)

### Compare & diff
![Compare & diff](docs/screens/compare-diff.png)

## Features

- **16 providers, one format** — OpenAI, Anthropic, Vercel AI SDK and every OpenAI-compatible API (Groq, Gemini, Mistral, DeepSeek, xAI, OpenRouter, Together, Fireworks, Perplexity, Cerebras, Ollama, LM Studio, Azure OpenAI) normalized to a single `UnifiedTrace` schema
- **Errors, not just successes** — rate limits, 4xx/5xx and timeouts are recorded with status, provider error code and the failing request
- **Names, tags, environments, sessions** — label calls by feature (`recipe.generate`), split production from staging, open a whole chat conversation at once; filter by any of them
- **Cost tracking** — prices for common models including cached-token rates; dated aliases use the base model rate when no snapshot-specific price is listed. Use `PRICING_FILE` for custom prices
- **Alerts & digests** — error-rate, p95 latency and daily cost alerts to e-mail, Slack, PagerDuty or a webhook; daily and weekly e-mail summaries
- **PII masking** — e-mails, phone and card numbers masked in the SDK before sending, or on the server before storing
- **Self-hosting** — Docker image + compose file, SQLite with nightly backups, invite-only sign-ups, keep-forever retention
- **Chat-style visualization** — role-aware message bubbles (user / assistant / tool)
- **Tool call inspection** — collapsible blocks showing tool name, JSON input, and results
- **System prompt viewer** — collapsible, shown once at the top of the thread
- **Usage stats** — input/output tokens, cache hits (⚡), and latency per trace
- **Provider filter + pagination** — filter by provider, navigate large trace sets
- **Raw JSON access** — full original log available at the bottom of every detail page
- **REST API** — ingest traces programmatically from any language or SDK
- **Anthropic attachments** — Message text summarizes base64 documents and tool-result attachments by media type and encoded length. The raw trace still includes the original payload.
- **Auto-instrumentation** — `@llm-lens/instrument` patches your OpenAI or Anthropic client in-place; every call is captured with zero changes to your application logic
- **App usage analytics** — built-in pageview and live-session tracking on the dashboard, no third-party analytics service required

## Tech stack

| Layer | Technology |
|---|---|
| Frontend | Nuxt 4, Vue 3, UnoCSS |
| Backend | Fastify 5, fastify-decorators |
| Database | SQLite via Drizzle ORM + `@libsql/client` |
| Parsers | Pure TypeScript, zero runtime deps |
| Tests | Vitest (parsers, pricing, PII, instrument) + Playwright e2e |
| Monorepo | pnpm workspaces |

## Project structure

```
llm-lens/
├── apps/
│   ├── api/                    # Fastify REST API (port 3001)
│   │   └── src/
│   │       ├── controllers/    # Route handlers with @Controller decorators
│   │       └── db/             # Drizzle schema, client, repository
│   ├── web/                    # Nuxt 4 frontend (port 3000)
│   │   └── app/
│   │       ├── components/     # ProviderBadge, MessageBubble, ToolCallBlock, …
│   │       ├── composables/    # useTraces, useTrace
│   │       └── pages/          # / (list), /traces/[id] (detail)
│   ├── docs/                   # VitePress documentation (GitHub Pages /docs/)
│   ├── e2e/                    # Playwright end-to-end tests
│   └── playground/             # Vite + Vue demo client (port 5173)
├── docs/                       # Landing page (GitHub Pages root)
└── packages/
    ├── types/                  # @llm-lens/types — UnifiedTrace + provider schemas
    ├── parsers/                # @llm-lens/parsers — parseAnthropicLog, parseOpenAILog, parseVercelAILog
    └── instrument/             # @llm-lens/instrument — auto-instrumentation wrappers (OpenAI, Anthropic)
```

## Documentation

Full documentation lives at **[wgorzawski.github.io/llm-lens/docs](https://wgorzawski.github.io/llm-lens/docs/)**:

- [Quick start](https://wgorzawski.github.io/llm-lens/docs/guide/quick-start): run LLM Lens and send a first trace
- [Instrumentation](https://wgorzawski.github.io/llm-lens/docs/guide/instrumentation): OpenAI, Anthropic, OpenAI-compatible APIs, Python and REST
- [Providers & pricing](https://wgorzawski.github.io/llm-lens/docs/guide/providers): the 16 providers, cost calculation, `PRICING_FILE`, raw log schemas
- [Organizations, roles & API keys](https://wgorzawski.github.io/llm-lens/docs/guide/teams)
- [Alerts & integrations](https://wgorzawski.github.io/llm-lens/docs/guide/alerts): e-mail, Slack, PagerDuty, webhooks
- [Deployment](https://wgorzawski.github.io/llm-lens/docs/self-hosting/deployment): Docker, production checklist, reverse proxy, backups, retention, upgrades
- [Configuration](https://wgorzawski.github.io/llm-lens/docs/self-hosting/configuration): every environment variable
- [REST API](https://wgorzawski.github.io/llm-lens/docs/reference/rest-api)

The docs source is in [`apps/docs`](apps/docs) (VitePress); `pnpm --filter @llm-lens/docs docs:dev` serves it locally.

## Running from source

### Prerequisites

- Node.js ≥ 24
- pnpm ≥ 11

### Install

```bash
git clone https://github.com/wgorzawski/llm-lens.git
cd llm-lens
pnpm install
```

### Build shared packages

```bash
pnpm --filter @llm-lens/types build
pnpm --filter @llm-lens/parsers build
pnpm --filter @llm-lens/instrument build
```

### Configure environment

```bash
cp apps/api/.env.example apps/api/.env
```

Edit `apps/api/.env` and set at minimum:

```
JWT_SECRET=<any random string, e.g. output of `openssl rand -hex 32`>
```

All other variables have sensible defaults for local development; see [Configuration](https://wgorzawski.github.io/llm-lens/docs/self-hosting/configuration) for the full list.

### Run

Start both servers in separate terminals:

```bash
# Terminal 1 — API (port 3001)
pnpm --filter @llm-lens/api dev

# Terminal 2 — Frontend (port 3000)
pnpm --filter @llm-lens/web dev
```

Open [http://localhost:3000](http://localhost:3000).

The SQLite database is created automatically at `./llm-lens.db` on first run.

## Playground

`apps/playground` is a minimal Vite + Vue app that demonstrates end-to-end instrumentation. It simulates an external application that uses llm-lens to observe its LLM calls.

```bash
pnpm --filter @llm-lens/playground dev
# → http://localhost:5173
```

Open **Config**, paste your LLM Lens API key alongside your Anthropic and OpenAI keys (stored in `localStorage`), then type a prompt and click **Send to all providers**. Both providers are called in parallel via their instrumented clients — traces appear in the main llm-lens UI at `http://localhost:3000` immediately.

## Development

### Run tests

```bash
# Unit tests: parsers, pricing and PII masking; the instrument SDK
pnpm --filter @llm-lens/parsers test
pnpm --filter @llm-lens/instrument test

# End-to-end tests (requires running API + web dev servers)
pnpm --filter @llm-lens/e2e test
```

### Add a new provider

See [Add a new provider](https://wgorzawski.github.io/llm-lens/docs/guide/providers#add-a-new-provider) in the docs and [CONTRIBUTING.md](CONTRIBUTING.md#adding-a-provider).

### Typecheck all packages

```bash
pnpm typecheck
```

## Contributing

Contributions are welcome! See [CONTRIBUTING.md](CONTRIBUTING.md) for the setup, the checks to run and how to add a provider. Issues labelled [`good first issue`](https://github.com/wgorzawski/llm-lens/labels/good%20first%20issue) are a good place to start, and questions and ideas go to [Discussions](https://github.com/wgorzawski/llm-lens/discussions).

## License

[MIT](LICENSE)
