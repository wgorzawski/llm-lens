# Quick start

LLM Lens runs as one Docker image with SQLite inside. This page takes you from nothing to a first trace in the UI.

## 1. Run LLM Lens

You need Docker with the Compose plugin.

```bash
mkdir llm-lens && cd llm-lens
curl -fsSLO https://raw.githubusercontent.com/wgorzawski/llm-lens/master/docker-compose.yml
curl -fsSL https://raw.githubusercontent.com/wgorzawski/llm-lens/master/.env.docker.example -o .env
sed -i.bak "s/^JWT_SECRET=$/JWT_SECRET=$(openssl rand -hex 32)/" .env
docker compose up -d
```

This starts two containers from the same image (`ghcr.io/wgorzawski/llm-lens`):

| Service | Port | What it is |
|---|---|---|
| `web` | 3000 | The Nuxt web app |
| `api` | 3001 | The REST API that receives traces |

Data (the SQLite database, uploads and daily backups) lives in the `llmlens-data` volume. `JWT_SECRET` is the only required setting; everything else in `.env` is covered in [Configuration](/self-hosting/configuration).

::: tip Pin a version
`docker compose up -d` pulls `latest`. To stay on a release, set `LLM_LENS_VERSION=0.1.0` (or whichever version you want) in `.env`. See [upgrading](/self-hosting/deployment#upgrading).
:::

## 2. First login

Open `http://localhost:3000` and create an account. The first account on a fresh install becomes the owner of its organization. Later you can close sign-ups with `REGISTRATION_ENABLED=false` and invite people instead, see [Organizations, roles and API keys](/guide/teams).

## 3. Create an API key

Go to **Settings -> API keys** and create a key. Pick an environment (`production`, `staging`, `ci` or `dev`) and keep the default scopes (`read` and `write`), or restrict it to `write` if the key only needs to send traces.

The key looks like `llmlens_sk_prod_...` and is shown once, so copy it now. Put it in your app's environment, for example as `LLM_LENS_API_KEY`.

## 4. Send a first trace

### With the SDK (Node.js)

```bash
npm i @llm-lens/instrument openai
```

```ts
import OpenAI from "openai";
import { instrumentOpenAI } from "@llm-lens/instrument";

const openai = instrumentOpenAI(new OpenAI(), {
  apiUrl: "http://localhost:3001",
  apiKey: process.env.LLM_LENS_API_KEY!,
});

await openai.chat.completions.create({
  model: "gpt-4o-mini",
  messages: [{ role: "user", content: "Say hello in five words." }],
});
```

Your call sites do not change. The wrapper reports each call to LLM Lens in the background. For Anthropic, Groq and other providers see [Instrumentation](/guide/instrumentation).

### With curl (any language)

If you cannot use the SDK, post the request and response you already have to `/api/traces/<provider>`:

```bash
curl -X POST http://localhost:3001/api/traces/openai \
  -H "Authorization: Bearer $LLM_LENS_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "request": {
      "model": "gpt-4o-mini",
      "messages": [{ "role": "user", "content": "Hello" }]
    },
    "response": {
      "id": "chatcmpl-first-trace",
      "object": "chat.completion",
      "created": 1715700000,
      "model": "gpt-4o-mini",
      "choices": [{
        "index": 0,
        "message": { "role": "assistant", "content": "Hi there!" },
        "finish_reason": "stop"
      }],
      "usage": { "prompt_tokens": 8, "completion_tokens": 3, "total_tokens": 11 }
    },
    "durationMs": 410,
    "metadata": { "name": "first-trace", "env": "dev" }
  }'
```

The API answers `201` with the normalized trace, including the computed cost. Posting the same response `id` again returns `409`.

## 5. Look at it

Refresh the trace list in the web app. You should see the call with its messages, token counts, cost and latency. Open it for the full thread and the raw provider log.

## Where next

- [Instrumentation](/guide/instrumentation): names, environments, tags, sessions and PII masking in the SDK.
- [Providers and pricing](/guide/providers): all 16 providers and how cost is computed.
- [Alerts and integrations](/guide/alerts): error-rate, latency and cost alerts.
- [Deployment](/self-hosting/deployment): reverse proxy, backups, retention and the production checklist.
- [REST API](/reference/rest-api): every endpoint.
