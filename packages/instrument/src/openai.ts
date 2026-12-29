import type OpenAI from "openai";
import { isTraced, traceCreate, type LLMLensConfig } from "./core.js";

export type { LLMLensConfig } from "./core.js";

/**
 * Patches client.chat.completions.create in place so every non-streaming call is sent
 * to llm-lens - successful ones with the response, failed ones (rate limits, 4xx/5xx,
 * timeouts) with the error.
 *
 * The SDK's own promise is returned untouched, so `.withResponse()` / `.asResponse()`
 * keep working, nothing is awaited on the app's side and llm-lens being down never
 * affects the call. Streaming calls are passed through untouched.
 */
export function instrumentOpenAI<T extends OpenAI>(client: T, config: LLMLensConfig): T {
  const completions = client.chat.completions;
  if (isTraced(completions.create)) return client; // already instrumented

  
  const original = completions.create.bind(completions) as (params: unknown, options?: unknown) => Promise<unknown>;
  const path = config.provider ?? "openai";

  Object.assign(completions, { create: traceCreate(config, path, original) });

  return client;
}
