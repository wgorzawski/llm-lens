import type {
  OpenAIRawLog,
  OpenAIMessage,
  OpenAIToolCall,
  UnifiedTrace,
  TraceMessage,
  TraceContentBlock,
  ToolCall,
  TraceContext,
  TraceMetadata,
  OpenAICompatibleProvider,
} from "@llm-lens/types";
import type { ParseResult } from "./types.js";
import { computeCostDetailed } from "./pricing.js";

export interface ParseOpenAIOptions {
  /** Provider to record - "groq" and other OpenAI-compatible APIs share this parser */
  provider?: OpenAICompatibleProvider;
}

export function parseOpenAILog(raw: OpenAIRawLog, options: ParseOpenAIOptions = {}): ParseResult {
  try {
    const { request, response, error, timestamp, durationMs } = raw;
    const provider = options.provider ?? "openai";

    if (!request || !Array.isArray(request.messages)) {
      return { success: false, error: "Log has no request messages" };
    }
    if (!response && !error) {
      return { success: false, error: "Log needs either a response or an error" };
    }

    const systemPrompt = extractSystemPrompt(request.messages);
    const messages = request.messages
      .filter((m) => m.role !== "system" && m.role !== "developer")
      .map(normalizeMessage);
    const context = contextMetadata(raw.metadata);

    if (!response) {
      const err = error ?? { message: "" };
      const time = timestamp ? new Date(timestamp) : new Date();
      const trace: UnifiedTrace = {
        id: `err_${crypto.randomUUID()}`,
        timestamp: time.toISOString(),
        messages,
        usage: { inputTokens: 0, outputTokens: 0 },
        metadata: {
          model: request.model,
          provider,
          durationMs,
          costUsd: 0,
          temperature: request.temperature,
          maxTokens: request.max_tokens ?? request.max_completion_tokens,
          systemPrompt,
          // network errors and timeouts have no HTTP status - record them as 599
          statusCode: err.status ?? 599,
          error: err.message || "Request failed",
          errorCode: err.code ?? err.type,
          ...context,
        },
        raw,
      };
      return { success: true, trace };
    }

    const choice = response.choices?.[0];
    if (!choice) {
      return { success: false, error: "Response has no choices" };
    }

    const assistantMessage = normalizeAssistantMessage(choice.message);
    messages.push(assistantMessage);
    // With n > 1 the other choices are alternative completions; record them too
    for (const extra of (response.choices ?? []).slice(1)) {
      messages.push(normalizeAssistantMessage(extra.message));
    }

    // Some OpenAI-compatible providers omit usage or its counters
    const u = response.usage ?? {};
    const inputTokens = Number.isFinite(u.prompt_tokens) ? (u.prompt_tokens as number) : 0;
    const outputTokens = Number.isFinite(u.completion_tokens) ? (u.completion_tokens as number) : 0;
    const cachedTokens = Number.isFinite(u.prompt_tokens_details?.cached_tokens)
      ? (u.prompt_tokens_details?.cached_tokens as number)
      : 0;
    const model = response.model ?? request.model;
    const reasoning = choice.message.reasoning ?? choice.message.reasoning_content;

    const trace: UnifiedTrace = {
      id: response.id || `${provider}_${crypto.randomUUID()}`,
      // Some compatible providers omit both the raw timestamp and created
      timestamp: new Date(
        timestamp ?? (Number.isFinite(response.created) ? (response.created as number) * 1000 : Date.now()),
      ).toISOString(),
      messages,
      usage: {
        inputTokens,
        outputTokens,
        cacheReadTokens: u.prompt_tokens_details?.cached_tokens,
      },
      metadata: {
        model,
        provider,
        durationMs,
        costUsd: computeCostDetailed(
          model,
          {
            // prompt_tokens includes the cached ones, which are billed at the cache rate
            inputTokens: inputTokens - cachedTokens,
            cacheReadTokens: cachedTokens,
            outputTokens,
          },
          provider
        ),
        stopReason: normalizeFinishReason(choice.finish_reason),
        temperature: request.temperature,
        maxTokens: request.max_tokens ?? request.max_completion_tokens,
        systemPrompt,
        ...(reasoning ? { reasoning } : {}),
        ...(u.completion_tokens_details?.reasoning_tokens
          ? { reasoningTokens: u.completion_tokens_details.reasoning_tokens }
          : {}),
        ...context,
      },
      raw,
    };

    return { success: true, trace };
  } catch (err) {
    return {
      success: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

/** Copies the caller context (label, env, session...) onto trace metadata, ignoring bad values */
export function contextMetadata(ctx: TraceContext | undefined): Partial<TraceMetadata> {
  if (!ctx || typeof ctx !== "object") return {};
  const str = (v: unknown, max = 200) => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : undefined);
  const out: Partial<TraceMetadata> = {};
  const name = str(ctx.name);
  const env = str(ctx.env, 50);
  const sessionId = str(ctx.sessionId);
  const endUserId = str(ctx.userId);
  if (name) out.name = name;
  if (env) out.env = env;
  if (sessionId) out.sessionId = sessionId;
  if (endUserId) out.endUserId = endUserId;
  if (Array.isArray(ctx.tags)) {
    const tags = ctx.tags.map((t) => str(t, 50)).filter((t): t is string => !!t).slice(0, 20);
    if (tags.length) out.tags = tags;
  }
  return out;
}

function extractSystemPrompt(messages: OpenAIMessage[]): string | undefined {
  const parts = messages
    .filter((m) => m.role === "system" || m.role === "developer")
    .map((m) => contentText(m.content))
    .filter((text) => text.trim().length > 0);
  return parts.length > 0 ? parts.join("\n") : undefined;
}

function normalizeMessage(msg: OpenAIMessage): TraceMessage {
  switch (msg.role) {
    case "user": {
      if (typeof msg.content === "string") {
        return { role: "user", content: msg.content };
      }
      if (!Array.isArray(msg.content)) return { role: "user", content: JSON.stringify(msg.content ?? "") };
      const blocks: TraceContentBlock[] = msg.content.map((part): TraceContentBlock => {
        if (part.type === "text") return { type: "text", text: part.text };
        if (part.type === "image_url" && part.image_url?.url) {
          return { type: "image", mimeType: "image/unknown", data: part.image_url.url };
        }
        return { type: "text", text: JSON.stringify(part) };
      });
      return { role: "user", content: blocks };
    }

    case "assistant":
      return normalizeAssistantMessage({
        content: contentText(msg.content),
        refusal: msg.refusal,
        tool_calls: msg.tool_calls,
        function_call: msg.function_call,
      });

    case "tool": {
      return {
        role: "tool",
        content: [
          {
            type: "tool_result",
            toolResult: { toolCallId: msg.tool_call_id, content: contentText(msg.content) },
          },
        ],
      };
    }

    default:
      return { role: "user", content: JSON.stringify(msg) };
  }
}

/** Message content can be a string or (in newer SDKs) an array of text parts */
function contentText(content: unknown): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .map((p: unknown) => (p && typeof p === "object" && "text" in p ? String(p.text) : JSON.stringify(p)))
      .join("\n");
  }
  return content == null ? "" : JSON.stringify(content);
}

function normalizeAssistantMessage(msg: {
  content: string | null;
  refusal?: string | null;
  tool_calls?: OpenAIToolCall[];
  function_call?: { name: string; arguments: string };
}): TraceMessage {
  const toolCalls = (msg.tool_calls ?? []).map(normalizeToolCall);
  // The legacy completions shape carried the call in a single function_call field
  if (msg.function_call?.name) toolCalls.push(normalizeLegacyFunctionCall(msg.function_call));
  const blocks: TraceContentBlock[] = [];
  if (msg.content) blocks.push({ type: "text", text: msg.content });
  // A refusal with content: null would otherwise render as an empty message
  if (msg.refusal) blocks.push({ type: "text", text: msg.content ? `[refusal] ${msg.refusal}` : msg.refusal });
  for (const tc of toolCalls) blocks.push({ type: "tool_use", toolCall: tc });

  const message: TraceMessage = { role: "assistant", content: blocks };
  if (toolCalls.length > 0) message.toolCalls = toolCalls;
  return message;
}

function normalizeLegacyFunctionCall(fc: { name: string; arguments: string }): ToolCall {
  let input: Record<string, unknown>;
  try {
    input = JSON.parse(fc.arguments) as Record<string, unknown>;
  } catch {
    input = { _raw: fc.arguments };
  }
  return { id: `legacy_${fc.name}`, name: fc.name, input };
}

function normalizeToolCall(tc: OpenAIToolCall): ToolCall {
  // Non-function tool call types (e.g. type: "custom") have no .function
  if (!tc.function) {
    return { id: tc.id, name: tc.type || "unknown", input: { _raw: tc } };
  }
  let input: Record<string, unknown>;
  try {
    input = JSON.parse(tc.function.arguments) as Record<string, unknown>;
  } catch {
    input = { _raw: tc.function.arguments };
  }
  return { id: tc.id, name: tc.function.name, input };
}

function normalizeFinishReason(
  reason: "stop" | "length" | "tool_calls" | "content_filter" | null
): string | undefined {
  if (!reason) return undefined;
  const map: Record<string, string> = {
    stop: "end_turn",
    length: "max_tokens",
    tool_calls: "tool_use",
    content_filter: "content_filter",
  };
  return map[reason] ?? reason;
}
