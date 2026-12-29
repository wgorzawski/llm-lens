import type Anthropic from "@anthropic-ai/sdk";
import { isTraced, traceCreate, type LLMLensConfig } from "./core.js";

/**
 * Patches client.messages.create in place so every non-streaming call is sent to
 * llm-lens. Returns the SDK's own promise untouched (see instrumentOpenAI).
 */
export function instrumentAnthropic<T extends Anthropic>(client: T, config: LLMLensConfig): T {
  const messages = client.messages;
  if (isTraced(messages.create)) return client; // already instrumented
  const original = messages.create.bind(messages) as (params: unknown, options?: unknown) => Promise<unknown>;

  Object.assign(messages, { create: traceCreate(config, "anthropic", original) });

  return client;
}
