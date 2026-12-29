# Providers and pricing

LLM Lens normalizes every provider into one `UnifiedTrace` format: messages (with tool calls and results), usage, cost, latency and metadata. The original log is kept alongside it and shown at the bottom of each trace.

## Supported providers

There are 16 providers. The ingest endpoint is always `POST /api/traces/<id>`.

| ID | Label | OpenAI-compatible | Default base URL | Key env var |
|---|---|---|---|---|
| `openai` | OpenAI | yes | `https://api.openai.com/v1` | `OPENAI_API_KEY` |
| `anthropic` | Anthropic | no | `https://api.anthropic.com/v1` | `ANTHROPIC_API_KEY` |
| `vercel-ai` | Vercel AI | no | - | - |
| `groq` | Groq | yes | `https://api.groq.com/openai/v1` | `GROQ_API_KEY` |
| `gemini` | Gemini | yes | `https://generativelanguage.googleapis.com/v1beta/openai` | `GEMINI_API_KEY` |
| `mistral` | Mistral | yes | `https://api.mistral.ai/v1` | `MISTRAL_API_KEY` |
| `deepseek` | DeepSeek | yes | `https://api.deepseek.com/v1` | `DEEPSEEK_API_KEY` |
| `xai` | xAI | yes | `https://api.x.ai/v1` | `XAI_API_KEY` |
| `openrouter` | OpenRouter | yes | `https://openrouter.ai/api/v1` | `OPENROUTER_API_KEY` |
| `together` | Together AI | yes | `https://api.together.xyz/v1` | `TOGETHER_API_KEY` |
| `fireworks` | Fireworks | yes | `https://api.fireworks.ai/inference/v1` | `FIREWORKS_API_KEY` |
| `perplexity` | Perplexity | yes | `https://api.perplexity.ai` | `PERPLEXITY_API_KEY` |
| `cerebras` | Cerebras | yes | `https://api.cerebras.ai/v1` | `CEREBRAS_API_KEY` |
| `ollama` | Ollama | yes | `http://localhost:11434/v1` | - |
| `lmstudio` | LM Studio | yes | `http://localhost:1234/v1` | - |
| `azure-openai` | Azure OpenAI | yes | your deployment URL | `AZURE_OPENAI_API_KEY` |

The base URL is what you point the OpenAI SDK at (see [Instrumentation](/guide/instrumentation#groq-and-other-openai-compatible-apis)). The key env var is only used by the server for **Replay**, which re-runs a stored trace against its provider. Set it in the API's environment if you want replay for that provider. To replay against a different base URL, set `<ID>_BASE_URL` on the server, where the id is upper-cased with dashes turned into underscores: `OLLAMA_BASE_URL`, `LMSTUDIO_BASE_URL`, `AZURE_OPENAI_BASE_URL` and so on. Azure OpenAI has no default URL, so replay needs `AZURE_OPENAI_BASE_URL` (a query string such as `?api-version=...` is kept).

Every OpenAI-compatible provider shares one parser and is recorded under its own provider id. The Vercel AI SDK has its own format, see below.

## How cost is computed

Prices are USD per 1M tokens. Cost is computed when a trace is ingested and stored in the trace's metadata, so a changed price list applies to traces ingested after the change.

```
cost = (input * in
      + cacheRead  * (cacheRead  ?? in)
      + cacheWrite * (cacheWrite ?? in)
      + output * out) / 1,000,000
```

- **Unknown models cost 0.** If a model is not in the price list, `costUsd` is `0` rather than a guess.
- **Ollama and LM Studio are always free** (cost `0`), unless you override a price for them.
- **Built-in prices** exist for Anthropic, OpenAI (also used for Azure OpenAI), Groq, Gemini, xAI, DeepSeek and Mistral. They are in `packages/parsers/src/pricing.ts`. For the other gateways (OpenRouter, Together, Fireworks, Perplexity, Cerebras) a model is priced only if its name matches a model in those tables (or a custom price), otherwise it costs `0`.
- **Vercel AI** traces are priced by model name alone, without a provider.

### Cache tokens

Cached input tokens are billed at the cache rate when the model has one:

- **Anthropic:** `cache_read_input_tokens` is billed at `cacheRead` and `cache_creation_input_tokens` at `cacheWrite`. Both are shown on the trace.
- **OpenAI-compatible:** `prompt_tokens_details.cached_tokens` is subtracted from `prompt_tokens` and billed at `cacheRead`.
- If a price has no `cacheRead` / `cacheWrite`, those tokens are billed as normal input.

### Aliases and prefixes

A model name is resolved in this order, and the first hit wins:

1. **Exact match.** Gateways often prefix a model with its vendor (`openai/gpt-4o`) or write the version with dots, so the lookup also tries the part after the last `/` and a version with dots turned into dashes. The provider's own table is checked first, then all tables.
2. **Undated base model.** A dated snapshot such as `gpt-4o-2024-08-06` or `claude-sonnet-4-20250514` falls back to its base (`gpt-4o`, `claude-sonnet-4`) when no snapshot-specific price is listed. A snapshot that has its own price (for example `gpt-4o-2024-05-13`) wins over the base.
3. **Prefix fallback.** A short list of prefixes (`claude-opus`, `claude-sonnet`, `gpt-4o`, `o3`, `gemini-2.5-flash`, ...) catches unknown variants of a family.

Lookups are case-insensitive.

## Custom prices (`PRICING_FILE`)

For fine-tunes, self-hosted models or new releases that the built-in list does not know, point `PRICING_FILE` at a JSON file on the API server:

```json
{
  "my-finetune": { "in": 1.5, "out": 6 },
  "together:meta-llama/Llama-3.3-70B-Instruct-Turbo": { "in": 0.88, "out": 0.88 },
  "claude-sonnet-4-6": { "in": 3, "out": 15, "cacheRead": 0.3, "cacheWrite": 3.75 }
}
```

- Keys are model ids, lower-cased when loaded. A key may be prefixed with a provider (`together:...`) to apply only to that provider.
- `in` and `out` are required numbers (USD per 1M tokens). `cacheRead` and `cacheWrite` are optional. Entries without numeric `in` and `out` are ignored.
- Custom prices win over the built-in tables, and they match the model id exactly (a dated snapshot still falls back to its undated base key). There is no prefix matching for custom entries.
- The file is read once at startup, so restart the API after editing it. If the file cannot be read or parsed, an error is logged and the built-in prices are used.

In Docker, mount the file into the `api` container and set the variable, for example `PRICING_FILE=/data/pricing.json` with the file in the `llmlens-data` volume.

## Provider schemas

These are the raw formats `POST /api/traces/<provider>` accepts. Every log can also carry `timestamp` (Unix ms), `durationMs` and an optional `metadata: { name, env, tags, sessionId, userId }`.

### Anthropic

```json
{
  "request": {
    "model": "claude-sonnet-4-6",
    "messages": [{ "role": "user", "content": "Hello" }],
    "system": "You are helpful.",
    "max_tokens": 1024
  },
  "response": {
    "id": "msg_01abc",
    "type": "message",
    "role": "assistant",
    "content": [{ "type": "text", "text": "Hi there!" }],
    "model": "claude-sonnet-4-6",
    "stop_reason": "end_turn",
    "stop_sequence": null,
    "usage": { "input_tokens": 12, "output_tokens": 5 }
  },
  "timestamp": 1715700000000,
  "durationMs": 320
}
```

### OpenAI (and every OpenAI-compatible provider)

```json
{
  "request": {
    "model": "gpt-4o",
    "messages": [
      { "role": "system", "content": "You are helpful." },
      { "role": "user", "content": "Hello" }
    ]
  },
  "response": {
    "id": "chatcmpl-abc",
    "object": "chat.completion",
    "created": 1715700000,
    "model": "gpt-4o-2024-08-06",
    "choices": [{
      "index": 0,
      "message": { "role": "assistant", "content": "Hi there!" },
      "finish_reason": "stop"
    }],
    "usage": { "prompt_tokens": 17, "completion_tokens": 5, "total_tokens": 22 }
  },
  "durationMs": 410
}
```

For a failed call, send `error: { status, message, code }` instead of `response`.

### Vercel AI SDK

Telemetry from the AI SDK's `experimental_telemetry`:

```json
{
  "type": "ai.generateText",
  "operationId": "op-abc",
  "model": "gpt-4o-mini",
  "provider": "openai",
  "timestamp": 1715700000000,
  "durationMs": 190,
  "input": {
    "system": "You are helpful.",
    "messages": [{ "role": "user", "content": "Hello" }]
  },
  "output": {
    "text": "Hi there!",
    "finishReason": "stop"
  },
  "usage": { "promptTokens": 12, "completionTokens": 5, "totalTokens": 17 }
}
```

`operationId` becomes the trace id.

## Add a new provider

An OpenAI-compatible provider needs:

1. An entry in `PROVIDERS` in `packages/types/src/trace.ts`.
2. Its prices in `packages/parsers/src/pricing.ts`.
3. Its id in the instrument package's `OpenAICompatibleProviderId` (`packages/instrument/src/core.ts`).
4. A colour in `apps/web/app/assets/css/tokens.css` and `traces.css`.

A provider with its own format also needs:

1. Raw log types in `packages/types/src/providers/<provider>.ts`, exported from `packages/types/src/index.ts`.
2. A parser `parse<Provider>Log(raw): ParseResult` in `packages/parsers/src/<provider>.ts`, exported from `packages/parsers/src/index.ts`.
3. A `POST /traces/<provider>` handler in `apps/api/src/controllers/traces.controller.ts`.
4. Tests in `packages/parsers/src/__tests__/<provider>.test.ts`.

See also [CONTRIBUTING.md](https://github.com/wgorzawski/llm-lens/blob/master/CONTRIBUTING.md).

## Anthropic documents

Messages label documents by title when supplied, show document URLs and preview the first 200 characters of plain text. Base64 documents and attachments in tool results display their media type and encoded length. The original data remains in the raw trace.
