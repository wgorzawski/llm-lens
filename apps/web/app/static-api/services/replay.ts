import { PROVIDERS, isTraceProvider, providerLabel } from "@llm-lens/types";
import type { TraceMessage, TraceProvider, UnifiedTrace } from "@llm-lens/types";
import { computeCost } from "@llm-lens/parsers";
import { randomId } from "../lib/crypto";

// Replay in the static demo. The real one (apps/api/src/services/replay.ts) sends the
// prompt to the provider with the server's API key; a browser-only demo has no keys, so
// the answer is simulated - deterministic, and labelled as such in the reply, the tags
// and the raw log. Which traces can be replayed, and the shape of the new trace, follow
// the API.

export type ReplayResult = { success: true; trace: UnifiedTrace } | { success: false; error: string };

export const SIMULATED_TAG = "simulated-replay";
const CHARS_PER_TOKEN = 4;
const FALLBACK_DURATION_MS = 1000;
const ASSISTANT = "assistant";

function textOf(content: TraceMessage["content"]): string {
  if (typeof content === "string") return content;
  return content
    .filter((b): b is { type: "text"; text: string } => b.type === "text")
    .map((b) => b.text)
    .join("\n");
}

function lastAnswer(trace: UnifiedTrace): string {
  return textOf(trace.messages.filter((m) => m.role === ASSISTANT).at(-1)?.content ?? "");
}

function simulatedAnswer(original: UnifiedTrace, label: string): string {
  const intro = `[Simulated replay] This static demo runs entirely in your browser, so nothing was sent to ${label}. `
    + "On a self-hosted LLM Lens server with the provider's API key configured, replay sends this prompt again and records the real answer.";
  const previous = lastAnswer(original);
  return previous ? `${intro}\n\nThe original answer, repeated for comparison:\n\n${previous}` : intro;
}

/** Where the API would send the replay; null when it couldn't (cf. replayTraceUnsafe) */
function replayTarget(provider: TraceProvider): { provider: TraceProvider; error?: string } {
  if (provider === "anthropic") return { provider };
  const targetId = provider === "vercel-ai" ? "openai" : provider;
  if (!isTraceProvider(targetId) || !PROVIDERS[targetId].openaiCompatible) {
    return { provider, error: `Replay not supported for provider "${provider}"` };
  }
  if (!PROVIDERS[targetId].baseUrl) return { provider, error: `Replay is not configured for ${providerLabel(targetId)}` };
  return { provider: targetId };
}

export function replayTrace(original: UnifiedTrace, nowIso: string): ReplayResult {
  const promptMessages = original.messages.filter((m) => m.role !== ASSISTANT);
  if (!promptMessages.length) return { success: false, error: "Trace has no prompt messages to replay" };

  const target = replayTarget(original.metadata.provider);
  if (target.error) return { success: false, error: target.error };

  const answer = simulatedAnswer(original, providerLabel(target.provider));
  const { usage, metadata } = original;
  const inputTokens = usage.inputTokens + (usage.cacheReadTokens ?? 0) + (usage.cacheCreationTokens ?? 0);
  const outputTokens = Math.ceil(answer.length / CHARS_PER_TOKEN);
  const isAnthropic = target.provider === "anthropic";
  return {
    success: true,
    trace: {
      id: randomId(),
      timestamp: nowIso,
      messages: [...promptMessages, { role: ASSISTANT, content: answer }],
      usage: { inputTokens, outputTokens },
      metadata: {
        model: metadata.model,
        provider: target.provider,
        name: isAnthropic ? undefined : metadata.name,
        durationMs: metadata.durationMs ?? FALLBACK_DURATION_MS,
        costUsd: computeCost(metadata.model, inputTokens, outputTokens, target.provider),
        stopReason: isAnthropic ? "end_turn" : "stop",
        temperature: metadata.temperature,
        maxTokens: metadata.maxTokens,
        systemPrompt: metadata.systemPrompt,
        tags: [SIMULATED_TAG],
      },
      raw: { simulated: true, note: "Replayed in the static demo - no request was sent to the provider." },
    },
  };
}
