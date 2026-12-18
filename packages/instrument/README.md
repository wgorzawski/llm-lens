# @llm-lens/instrument

Auto-instrumentation for [LLM Lens](https://github.com/wgorzawski/llm-lens), the self-hosted observability tool for LLM calls. Wrap your OpenAI, Anthropic or OpenAI-compatible client once and every call (prompt, response, tokens, cost, latency and errors) shows up in your LLM Lens instance. Your call sites stay the same.

```bash
npm i @llm-lens/instrument
```

```ts
import OpenAI from "openai";
import Anthropic from "@anthropic-ai/sdk";
import { instrumentOpenAI, instrumentAnthropic } from "@llm-lens/instrument";

const config = { apiUrl: "http://localhost:3001", apiKey: process.env.LLM_LENS_API_KEY! };

const openai = instrumentOpenAI(new OpenAI(), config);
const anthropic = instrumentAnthropic(new Anthropic(), config);
```

- Traces are sent in the background (fire-and-forget). Your code never waits for LLM Lens and never sees its errors.
- Failed calls (rate limits, 4xx/5xx, timeouts) are recorded too.
- A self-hosted instance that answers `429 Too Many Requests` (see `INGEST_RATE_LIMIT_PER_MIN`) is reported through `onError` with the HTTP status in the message; the SDK does not retry on its own.
- Optional PII masking, per-call names, tags, environments and sessions.
- Works with Groq, Gemini, Mistral, DeepSeek, xAI, OpenRouter, Ollama and other OpenAI-compatible APIs.

Requires Node.js 18 or newer. Streaming calls are passed through without being recorded.

Full options and examples: [Auto-instrumentation docs](https://github.com/wgorzawski/llm-lens#auto-instrumentation).

## License

MIT
