# Instrumentation

`@llm-lens/instrument` captures the calls your own code makes to a provider API. It patches the client in place, so existing call sites stay as they are.

It is not a connector to ChatGPT, Claude.ai or any other chat interface. If you have a script, backend, agent or RAG pipeline that calls OpenAI or Anthropic, wrapping the client is all it takes. From other languages, use the [REST API](/reference/rest-api) directly.

## How it works

Each `instrument*` function replaces the client's `create` method with a thin wrapper. The wrapper:

1. Calls the real provider API and returns the SDK's own promise unchanged, so `.withResponse()` and `.asResponse()` keep working.
2. Measures the wall-clock duration.
3. Sends the request and response to LLM Lens in the background (fire and forget, your code does not wait for it).
4. Sends failed calls too (rate limits, 4xx/5xx, timeouts) as error traces. Your code still gets the original error.

If the LLM Lens server is unreachable, the error is swallowed, or passed to your `onError` handler. Delivery times out after 3 seconds and at most 100 traces are in flight at once, so a slow LLM Lens never piles up memory. Instrumentation does not throw and does not slow your calls down.

LLM Lens is not a proxy. If it is down, your app does not notice.

## Install

::: code-group

```bash [npm]
npm i @llm-lens/instrument openai
```

```bash [pnpm]
pnpm add @llm-lens/instrument openai
```

```bash [yarn]
yarn add @llm-lens/instrument openai
```

:::

The package needs Node.js 18 or newer (it uses the built-in `fetch`). Install `@anthropic-ai/sdk` instead of `openai` if you use Anthropic.

## OpenAI

Wrap the client once at startup:

```ts
import OpenAI from "openai";
import { instrumentOpenAI } from "@llm-lens/instrument";

const client = instrumentOpenAI(new OpenAI(), {
  apiUrl: "http://localhost:3001",
  apiKey: process.env.LLM_LENS_API_KEY!,
});

// Every call below is now captured
const response = await client.chat.completions.create({
  model: "gpt-4o",
  messages: [{ role: "user", content: "Hello" }],
});
```

`apiKey` is an `llmlens_sk_...` key created in **Settings -> API keys**, see [Organizations, roles and API keys](/guide/teams#api-keys). A JWT sign-in token is also accepted as a Bearer token, but a scoped API key is the better choice for an app.

## Groq and other OpenAI-compatible APIs

Most providers speak the OpenAI Chat Completions format. Use the OpenAI SDK with their `baseURL` and tell LLM Lens which provider it is, so traces are labelled and priced correctly:

```ts
const groq = instrumentOpenAI(
  new OpenAI({ apiKey: process.env.GROQ_API_KEY, baseURL: "https://api.groq.com/openai/v1" }),
  { apiUrl: "http://localhost:3001", apiKey: process.env.LLM_LENS_API_KEY!, provider: "groq" },
);
```

`provider` accepts any OpenAI-compatible id: `openai` (default), `groq`, `gemini`, `mistral`, `deepseek`, `xai`, `openrouter`, `together`, `fireworks`, `perplexity`, `cerebras`, `ollama`, `lmstudio` and `azure-openai`. The base URL for each one is in the [provider table](/guide/providers#supported-providers).

## Anthropic

::: code-group

```bash [npm]
npm i @llm-lens/instrument @anthropic-ai/sdk
```

```bash [pnpm]
pnpm add @llm-lens/instrument @anthropic-ai/sdk
```

:::

```ts
import Anthropic from "@anthropic-ai/sdk";
import { instrumentAnthropic } from "@llm-lens/instrument";

const client = instrumentAnthropic(new Anthropic(), {
  apiUrl: "http://localhost:3001",
  apiKey: process.env.LLM_LENS_API_KEY!,
});

const response = await client.messages.create({
  model: "claude-sonnet-4-6",
  max_tokens: 1024,
  messages: [{ role: "user", content: "Hello" }],
});
```

## Naming calls

Give traces a name (shown in the list and filterable as "Feature"), an environment, tags or a session id. Set them statically with `metadata`, or per call with `context`, for example from `AsyncLocalStorage`:

```ts
import { AsyncLocalStorage } from "node:async_hooks";

const traceContext = new AsyncLocalStorage<{ name: string; sessionId?: string }>();

const client = instrumentOpenAI(new OpenAI(), {
  apiUrl,
  apiKey,
  metadata: { env: "production" },
  context: () => traceContext.getStore(),
});

await traceContext.run({ name: "recipe.generate" }, () =>
  client.chat.completions.create({ /* ... */ }),
);
```

`context()` is read when a call starts and is merged over `metadata`. If you do not set `env`, the trace gets the environment of the API key.

## Options

| Option | Type | Required | Description |
|---|---|---|---|
| `apiUrl` | `string` | yes | LLM Lens API base URL, e.g. `http://localhost:3001` |
| `apiKey` | `string` | yes | `llmlens_sk_...` API key (or a JWT), sent as a Bearer token |
| `provider` | `OpenAICompatibleProviderId` | no | Provider recorded for OpenAI-compatible APIs. Default `"openai"`. Used by `instrumentOpenAI` only |
| `enabled` | `boolean` | no | `false` passes every call straight through (kill switch). Default `true` |
| `metadata` | `{ name?, env?, tags?, sessionId?, userId? }` | no | Context sent with every trace |
| `context` | `() => metadata \| undefined` | no | Per-call context, read when the call starts |
| `skip` | `(params) => boolean` | no | Return `true` to not trace a call (e.g. health pings). `params` is the request body you passed to `create` |
| `maskPII` | `boolean` | no | Replace e-mails, phone and card numbers with `[email]`, `[phone]`, `[card]` before sending. Default `false` |
| `redact` | `(text: string) => string` | no | Custom redaction applied to every string sent, after `maskPII` |
| `timeoutMs` | `number` | no | Delivery timeout in ms. Default `3000` |
| `maxInFlight` | `number` | no | Traces sent at once before new ones are dropped. Default `100` |
| `onError` | `(err: unknown) => void` | no | Called when submission fails or a trace is dropped. Silent by default |

If your `skip` function throws, the error goes to `onError` and the call is traced anyway.

PII can also be masked on the server before storing, by turning on `maskPII` in the user's preferences. The SDK option masks before the data leaves your process.

## Limitations

- **Streaming is not captured.** Calls with `stream: true` pass through untouched. Capturing them would mean buffering the whole stream before handing it back, which changes the timing your code sees.
- **Only `chat.completions.create` (OpenAI) and `messages.create` (Anthropic) are patched.** Embeddings, images and other endpoints are not traced.
- **Node.js only.** The SDK is Node-oriented. From Python and other languages, send the log to the REST API.

## From Python

Call OpenAI with the official package, then post the request and response to `/api/traces/openai` with an `llmlens_sk_...` key that has the `write` scope:

```bash
pip install openai requests
```

```python
import os
import time

import requests
from openai import OpenAI

LLMLENS_URL = os.environ.get("LLMLENS_URL", "http://localhost:3001")
LLMLENS_KEY = os.environ["LLMLENS_KEY"]  # llmlens_sk_... with the write scope

client = OpenAI()
request_body = {
    "model": "gpt-4o-mini",
    "messages": [{"role": "user", "content": "Say hello in five words."}],
}

started = time.time()
completion = client.chat.completions.create(**request_body)

trace = {
    "request": request_body,
    "response": completion.model_dump(mode="json"),
    "timestamp": int(started * 1000),
    "durationMs": int((time.time() - started) * 1000),
    "metadata": {"name": "python-example", "env": "dev", "tags": ["python"]},
}

response = requests.post(
    f"{LLMLENS_URL}/api/traces/openai",
    json=trace,
    headers={"Authorization": f"Bearer {LLMLENS_KEY}"},
    timeout=30,
)
response.raise_for_status()
print(response.json()["id"])
```

- `metadata.name` is the trace name shown in the list and filterable as "Feature". `env` defaults to the key's environment. `tags` are filterable too.
- The server normalizes the log: `provider`, `model` and a `costUsd` computed from the usage block come back in the response.
- A failed call can be posted with `error: { status, message, code }` instead of `response`.
- A second post with the same response id returns `409`. The id is the trace id, so a retry does not duplicate a call that was already ingested.
