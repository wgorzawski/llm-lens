# Configuration

LLM Lens is configured with environment variables. In Docker Compose they go in `.env` next to `docker-compose.yml`. When running from source, the API reads `apps/api/.env` (start from `apps/api/.env.example`).

Only `JWT_SECRET` is required. Everything else has a default.

::: tip Which service reads what
Variables in the API sections are read by the API container. The web app reads only the `NUXT_*` ones. In the compose file, `PUBLIC_API_URL` and `REGISTRATION_ENABLED` from `.env` are translated into the web app's variables for you.
:::

## Core

| Variable | Default | Description |
|---|---|---|
| `JWT_SECRET` | none, **required** | Secret that signs sign-in tokens. Use a random value of at least 32 characters (`openssl rand -hex 32`). The API refuses to start without it, and changing it signs everyone out. |
| `PORT` | `3001` | Port the API listens on. |
| `API_URL` | `http://localhost:3001` | Public URL of the API. Used to build OAuth callback URLs. |
| `FRONTEND_URL` | `http://localhost:3000` | Public URL of the web app. Used for invite links, OAuth redirects and links in alerts. |
| `CORS_ORIGINS` | empty (any origin) | Comma-separated origins allowed to call the API from a browser. Set it to the web app's URL in production. SDKs sending from servers are not affected. |
| `BODY_LIMIT_MB` | `10` | Maximum request body size in MB. Long prompts can exceed Fastify's 1 MB default. |
| `DATABASE_URL` | `file:./llm-lens.db` (`file:/data/llm-lens.db` in the image) | SQLite database. Created on first run. |
| `UPLOADS_DIR` | `./uploads` (`/data/uploads` in the image) | Where avatars and organization logos are stored. |

### Docker and web app

| Variable | Default | Description |
|---|---|---|
| `LLM_LENS_VERSION` | `latest` | Image tag used by the compose file, e.g. `0.1.0`. |
| `API_PORT` | `3001` | Host port published for the API in the compose file. |
| `WEB_PORT` | `3000` | Host port published for the web app in the compose file. The image's entrypoint also uses it as the web server's listen port when it is set inside the container. |
| `PUBLIC_API_URL` | `http://localhost:3001` | Compose only. API address the browser uses, passed to the web app as `NUXT_PUBLIC_API_BASE` (with `/api` appended). |
| `NUXT_PUBLIC_API_BASE` | `http://localhost:3001/api` | Web app. API URL used by the browser, including `/api`. |
| `NUXT_API_BASE_SERVER` | empty | Web app. API URL used by the web server for server-side rendering, when it differs from the browser's (the compose file sets `http://api:3001/api`). |
| `NUXT_PUBLIC_REGISTRATION_ENABLED` | `true` | Web app. `false` hides the sign-up links. The API enforces the real rule with `REGISTRATION_ENABLED`. |

## Auth and OAuth

| Variable | Default | Description |
|---|---|---|
| `REGISTRATION_ENABLED` | `true` | `false` closes sign-ups (e-mail and OAuth). The first account on a fresh install and people with a pending invite can still register. Set `NUXT_PUBLIC_REGISTRATION_ENABLED=false` on the web app too. |
| `JWT_TTL` | `30d` | How long a sign-in token is valid. Sessions can also be revoked in settings. |
| `AUTH_RATE_LIMIT_MAX` | `10` | Requests per minute per client for sign-in, registration and two-factor endpoints. |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | empty | Optional Google sign-in. Authorized redirect URI: `<API_URL>/api/auth/google/callback`. |
| `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET` | empty | Optional GitHub sign-in. Callback URL: `<API_URL>/api/auth/github/callback`. |
| `ADMIN_EMAILS` | empty | Comma-separated e-mails (case-insensitive) allowed to see instance-wide usage analytics (`GET /api/analytics/stats`, "App usage" on the dashboard). Empty means nobody. |

## E-mail

E-mail is used for threshold alerts, digests and sign-in notifications. It is off until `SMTP_HOST` is set. See [Alerts and integrations](/guide/alerts).

| Variable | Default | Description |
|---|---|---|
| `SMTP_HOST` | empty (e-mail off) | SMTP server host. |
| `SMTP_PORT` | `587` | SMTP port. |
| `SMTP_SECURE` | `false` | `true` for implicit TLS (usually port 465). |
| `SMTP_USER` | empty | SMTP user. Authentication is used only when this is set. |
| `SMTP_PASS` | empty | SMTP password. |
| `SMTP_FROM` | `LLM Lens <noreply@llmlens.dev>` | Sender address. Set it to an address your SMTP server may send from, e.g. `"LLM Lens <noreply@example.com>"`. |

## Security

| Variable | Default | Description |
|---|---|---|
| `TRUST_PROXY` | off | Set when the API is behind a reverse proxy so client IPs (rate limits, sessions) come from `X-Forwarded-For`. Accepts `true`, a number of proxy hops (e.g. `1`) or comma-separated IPs/CIDRs. Leave it unset when the API is exposed directly, otherwise clients can spoof their IP. |
| `ALLOW_PRIVATE_WEBHOOKS` | `false` | Slack and outbound webhooks refuse private, loopback and link-local addresses (SSRF protection). `true` allows them, only for trusted instances that must call internal services. |

## Data, retention and backups

| Variable | Default | Description |
|---|---|---|
| `DEFAULT_RETENTION_DAYS` | `7` (`0` in the Docker example `.env`) | Retention for newly created organizations, in days. `0` keeps traces forever. Existing organizations keep their own setting. |
| `BACKUP_DIR` | empty (off); `/data/backups` in the image | Directory for daily SQLite snapshots (`VACUUM INTO`). Disabled when empty. |
| `BACKUP_KEEP_DAYS` | `14` | How many days of snapshots to keep. |
| `PRICING_FILE` | empty | Path to a JSON file with custom model prices, USD per 1M tokens. See [Providers and pricing](/guide/providers#custom-prices-pricing-file). |

## Replay

**Replay** re-runs a stored trace against its provider from the server, so it needs that provider's key in the API's environment. All are optional. See the [provider table](/guide/providers#supported-providers).

| Variable | Default | Description |
|---|---|---|
| `OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, `GROQ_API_KEY` | empty | Keys for OpenAI, Anthropic and Groq. |
| `GEMINI_API_KEY`, `MISTRAL_API_KEY`, `DEEPSEEK_API_KEY`, `XAI_API_KEY`, `OPENROUTER_API_KEY` | empty | Keys for the other hosted providers. |
| `TOGETHER_API_KEY`, `FIREWORKS_API_KEY`, `PERPLEXITY_API_KEY`, `CEREBRAS_API_KEY` | empty | Keys for the other hosted providers. |
| `AZURE_OPENAI_API_KEY`, `AZURE_OPENAI_BASE_URL` | empty | Azure OpenAI key and your deployment URL, e.g. `https://<resource>.openai.azure.com/openai/deployments/<deployment>?api-version=2024-10-21`. |
| `OLLAMA_BASE_URL` | `http://localhost:11434/v1` | Ollama endpoint reachable from the API. Needs no key. |
| `LMSTUDIO_BASE_URL` | `http://localhost:1234/v1` | LM Studio endpoint reachable from the API. Needs no key. |
| `<ID>_BASE_URL` | the provider's default | Any other OpenAI-compatible provider's base URL can be overridden the same way, with the id upper-cased and dashes turned into underscores (e.g. `GROQ_BASE_URL`). |

## Analytics

| Variable | Default | Description |
|---|---|---|
| `ANALYTICS_PING_RATE_LIMIT_MAX` | `30` | Requests per minute allowed on the built-in analytics ping endpoint. |
| `INGEST_RATE_LIMIT_PER_MIN` | `120` | Requests per minute allowed on the trace ingestion endpoints (`POST /api/traces/<provider>`), keyed by API key, or by client IP for JWT callers. Exceeding it answers `429` with a `Retry-After` header. |
| `METRICS_ENABLED` | `false` | Serves `GET /api/metrics` in Prometheus text format: traces, cost, tokens and request duration by provider and model. |
| `METRICS_TOKEN` | empty | When set, the scrape must send `Authorization: Bearer <token>` (or `?token=`). Empty leaves the endpoint open to anyone who can reach the API. |
| `INGEST_RATE_LIMIT_PER_MIN` | `120` | Requests per minute allowed on the trace ingestion endpoints (`POST /api/traces/*`), keyed by API key, or by client IP for JWT callers. Exceeding it returns `429` with a `Retry-After` header. |
