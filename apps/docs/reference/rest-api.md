# REST API

::: info OpenAPI spec planned
This page is written by hand from the controllers. A generated OpenAPI spec is planned, see [issue #85](https://github.com/wgorzawski/llm-lens/issues/85).
:::

Base URL: `http://localhost:3001/api` (the API port, not the web app's). Request and response bodies are JSON. Errors have the shape `{ "error": "message" }`.

## Authentication

Send a Bearer token in the `Authorization` header. Two kinds are accepted:

- **API key** (`llmlens_sk_...`): for apps and CI. Created under **Settings -> API keys**, see [Organizations, roles and API keys](/guide/teams#api-keys). A key may only call the trace endpoints below, and each needs a scope.
- **Session token** (JWT): returned by `POST /api/auth/login` and `POST /api/auth/register`. A signed-in user can call everything, subject to their [role](/guide/teams#roles).

```bash
curl -H "Authorization: Bearer $LLM_LENS_API_KEY" http://localhost:3001/api/traces?limit=10
```

| Status | Meaning |
|---|---|
| `401` | Missing or invalid token, disabled API key, or an expired session |
| `403` | The key lacks the scope, the endpoint is not available to API keys, or the user's role is too low |

### What an API key can call

| Endpoint | Scope |
|---|---|
| `POST /api/traces/<provider>` | `write` |
| `GET /api/traces`, `GET /api/traces/:id`, `GET /api/traces/:id/notes` | `read` |
| `GET /api/orgs/me/stats` | `read` |
| `GET /api/export/traces`, `GET /api/export/usage` | `export` (or `read`) |

Everything else, including `GET /api/traces/facets`, needs a signed-in user.

## Ingest a trace

```http
POST /api/traces/anthropic
POST /api/traces/openai
POST /api/traces/vercel-ai
POST /api/traces/<provider>
```

`<provider>` is any other OpenAI-compatible id: `groq`, `gemini`, `mistral`, `deepseek`, `xai`, `openrouter`, `together`, `fireworks`, `perplexity`, `cerebras`, `ollama`, `lmstudio`, `azure-openai`. An unknown id returns `404`.

The body is the raw request and response log for that provider, see [Provider schemas](/guide/providers#provider-schemas). Besides the provider's own fields every log accepts:

| Field | Description |
|---|---|
| `timestamp` | Unix time in ms when the request was sent |
| `durationMs` | Round-trip time in ms |
| `metadata` | `{ name, env, tags, sessionId, userId }`. `env` defaults to the API key's environment |
| `error` | `{ status, message, code }`, instead of `response`, for a failed call (OpenAI-compatible providers and Anthropic) |

| Status | Meaning |
|---|---|
| `201` | Stored. The body is the normalized `UnifiedTrace`, including `costUsd` |
| `409` | A trace with the same id already exists. The id comes from the provider's response id, so retries are safe |
| `422` | The log could not be parsed |

If the user turned on PII masking, e-mails, phone and card numbers are masked before storing. If an outbound webhook is configured, a `trace.created` event is sent, see [Alerts and integrations](/guide/alerts#webhook-payload).

Required scope: `write`. Required role: `member`.

## List traces

```http
GET /api/traces?limit=50&offset=0&provider=anthropic&status=err
```

All query parameters are optional.

| Param | Type | Default | Description |
|---|---|---|---|
| `limit` | number | `50` | Page size, from 1 to 500 |
| `offset` | number | `0` | Pagination offset |
| `provider` | string | | Provider id, e.g. `anthropic`, `openai`, `groq` |
| `model` | string | | Model name |
| `status` | string | | `ok`, `warn` or `err`. `err` means an error or HTTP status 400+, `warn` is a slow call (1500 ms or more) |
| `latency` | string | | Latency bucket: `fast` (< 500 ms), `med` (500 ms to < 1500 ms), `slow` (1500 ms to < 5000 ms), `verySlow` (5000 ms or more) |
| `from` | string | | Only traces at or after this timestamp |
| `to` | string | | Only traces before this timestamp |
| `q` | string | | Full-text search |
| `sort` | string | `recent` | `recent`, `latency`, `cost` or `tokens` (descending) |
| `name` | string | | Trace name (`metadata.name`) |
| `env` | string | | Environment |
| `sessionId` | string | | Session id |
| `include` | string | | `raw` includes each trace's original provider log. It is left out of lists by default to keep them small |

Invalid values for `status`, `latency` and `sort` are ignored.

```json
{
  "traces": [],
  "total": 42,
  "limit": 50,
  "offset": 0
}
```

Scope: `read`.

## Get a trace

```http
GET /api/traces/:id
```

Returns the `UnifiedTrace`, always including `raw`. `404` if it does not exist or is not in your organization. Scope: `read`.

## Delete traces

```http
DELETE /api/traces/:id
```

Returns `204`. Requires a signed-in user with the `admin` role or higher.

```http
DELETE /api/traces
Content-Type: application/json

{ "ids": ["id1", "id2"] }
```

Returns `{ "deletedCount": 2 }`. `ids` must be a non-empty array. Same permissions as above.

## Star a trace

```http
PATCH /api/traces/:id
Content-Type: application/json

{ "starred": true }
```

`starred` must be a boolean. Returns the updated trace. Signed-in user, `member` or higher.

## Notes

```http
GET  /api/traces/:id/notes
POST /api/traces/:id/notes
```

`POST` takes `{ "body": "text" }` and returns `201` with the note. `body` is required. Reading needs the `read` scope. Posting needs a signed-in user with the `member` role or higher.

## Replay

```http
POST /api/traces/:id/replay
```

Re-runs the stored trace against its provider from the server and stores the result as a new trace linked to the original (`replayOf`). Returns `201` with the new trace, or `422` with an error, for example when the provider's key is not configured on the server (see [Configuration](/self-hosting/configuration#replay)). Signed-in user, `member` or higher.

## Filter values

```http
GET /api/traces/facets
```

```json
{
  "names":  [{ "name": "recipe.generate", "count": 120 }],
  "envs":   [{ "env": "production", "count": 800 }],
  "models": [{ "model": "gpt-4o", "count": 500 }]
}
```

Distinct trace names, environments and models, most used first, up to 100 each. Signed-in user.

## Export

```http
GET /api/export/traces   # gzip-compressed JSON Lines, one trace per line (traces.jsonl.gz)
GET /api/export/usage    # CSV: day,traces,input_tokens,output_tokens,cost_usd (usage.csv)
```

Scope: `export` or `read`.

## Dashboard stats

```http
GET /api/orgs/me/stats?range=24h
```

Aggregated numbers for the dashboard. `range` is `1h`, `24h`, `7d` or `30d`, and anything else falls back to `24h`. Scope: `read`.

## Health

```http
GET /health
```

Note: this is on the API root, not under `/api`, and needs no authentication. Returns `{ "status": "ok" }`, or `503` with `{ "status": "error", "error": "database unavailable" }` when the database does not answer.

## Sign in

For scripts that act as a user rather than with an API key:

```http
POST /api/auth/register   { "email": "...", "password": "..." }
POST /api/auth/login      { "email": "...", "password": "..." }
POST /api/auth/login/2fa  { "pendingToken": "...", "code": "..." }
```

`register` and `login` return `{ "token": "...", "user": { ... } }`. Passwords need at least 8 characters. If two-factor authentication is on, `login` returns `{ "requiresTwoFactor": true, "pendingToken": "..." }`, and `login/2fa` completes it with a code or recovery code. These endpoints are rate limited (`AUTH_RATE_LIMIT_MAX`, 10 per minute by default). `GET /api/auth/config` returns `{ "registrationEnabled": true }`.

## Metrics

`GET /api/metrics` serves the traces store in Prometheus text format for self-hosted monitoring:
`llmlens_traces_total`, `llmlens_cost_usd_total`, `llmlens_input_tokens_total`,
`llmlens_output_tokens_total`, and a `llmlens_request_duration_ms` histogram, all labelled by
`provider` and `model` (ingest counts also by `status`). The endpoint is disabled by default -
set [`METRICS_ENABLED=true`](/self-hosting/configuration) and optionally a `METRICS_TOKEN`, sent
as `Authorization: Bearer <token>` or `?token=`. It needs no API key and no signed-in user.

## Other endpoints

These back the web app. They need a signed-in user and are not covered in detail here:

| Area | Endpoints |
|---|---|
| API keys | `GET/POST /api/keys`, `PATCH/DELETE /api/keys/:id`, `POST /api/keys/:id/rotate`, see [API keys](/guide/teams#api-keys) |
| Organization and members | `/api/orgs/me`, `/api/orgs/me/members`, invites under `/api/orgs/invites/:token`, see [Organizations](/guide/teams) |
| Account | `/api/users/me` (profile, password, e-mail, preferences, avatar, 2FA, notification tests) |
| Sessions | `GET /api/sessions`, `DELETE /api/sessions/current`, `DELETE /api/sessions/:id` |
| Analytics | `POST /api/analytics/ping` (page views for the app's own usage stats) and `GET /api/analytics/stats` (instance admins only, see `ADMIN_EMAILS`) |
