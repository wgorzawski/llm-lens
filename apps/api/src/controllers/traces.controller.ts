import { createHash } from "node:crypto";
import { Controller, GET, POST, PATCH, DELETE } from "fastify-decorators";
import type { FastifyBaseLogger, FastifyReply, FastifyRequest } from "fastify";
import { parseAnthropicLog, parseOpenAILog, parseVercelAILog, maskPIIDeep, type ParseResult } from "@llm-lens/parsers";
import { OPENAI_COMPATIBLE_PROVIDERS } from "@llm-lens/types";
import type { AnthropicRawLog, OpenAIRawLog, VercelAIRawLog, TraceProvider, UnifiedTrace, OpenAICompatibleProvider } from "@llm-lens/types";
import {
  insertTrace,
  listTraces,
  listFacets,
  getTrace,
  setStarred,
  deleteTrace,
  deleteTraces,
  listNotes,
  addNote,
  type TraceSort,
  type TraceStatus,
  type LatencyBucket,
} from "../db/repository";
import { replayTrace } from "../services/replay";
import { safeFetch } from "../services/safe-fetch";
import { findUserById } from "../db/users.repository";

// Trace ingestion rate limit: a retry loop must not be able to flood the
// store (#84). Keyed by the API key when one is used - hashed, so the raw
// key never sits in the limiter's map - and by the client IP for JWT
// callers. INGEST_RATE_LIMIT_PER_MIN tunes the max; 429 answers carry the
// plugin's Retry-After header.
function ingestKey(request: FastifyRequest): string {
  const auth = request.headers.authorization ?? "";
  if (auth.startsWith("Bearer llmlens_sk_")) {
    return "key:" + createHash("sha256").update(auth).digest("hex");
  }
  return "ip:" + request.ip;
}

const INGEST_RATE_LIMIT = {
  max: parseInt(process.env["INGEST_RATE_LIMIT_PER_MIN"] ?? "120", 10),
  timeWindow: "1 minute",
  keyGenerator: ingestKey,
};

function userPreferences(user: { preferences: string } | null): Record<string, unknown> {
  try {
    return JSON.parse(user?.preferences || "{}") as Record<string, unknown>;
  } catch {
    return {};
  }
}

/** Delivery is best effort: a failing endpoint must not fail the ingest, so errors are only logged */
function fireWebhook(url: string, trace: UnifiedTrace, log: FastifyBaseLogger): void {
  safeFetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ event: "trace.created", trace }),
  })
    .then((res) => res.body?.cancel())
    .catch((err: unknown) => log.warn({ err }, "outbound webhook delivery failed"));
}

/**
 * Shared ingest path for every provider: fills the environment from the API key when the
 * caller didn't send one, masks PII when the user turned that on, then stores the trace.
 */
async function ingest(request: FastifyRequest, reply: FastifyReply, result: ParseResult) {
  if (!result.success) return reply.status(422).send({ error: result.error });
  const { userId, apiKeyEnv } = request.user;
  let trace: UnifiedTrace = result.trace;
  if (!trace.metadata.env && apiKeyEnv) trace = { ...trace, metadata: { ...trace.metadata, env: apiKeyEnv } };

  const prefs = userPreferences(await findUserById(userId));
  if (prefs["maskPII"] === true) {
    trace = {
      ...trace,
      messages: maskPIIDeep(trace.messages),
      metadata: {
        ...trace.metadata,
        systemPrompt: trace.metadata.systemPrompt && maskPIIDeep(trace.metadata.systemPrompt),
        reasoning: trace.metadata.reasoning && maskPIIDeep(trace.metadata.reasoning),
        error: trace.metadata.error && maskPIIDeep(trace.metadata.error),
      },
      raw: maskPIIDeep(trace.raw),
    };
  }

  try {
    await insertTrace(trace, userId);
  } catch (err) {
    if (String((err as { message?: string })?.message ?? err).includes("UNIQUE")) {
      return reply.status(409).send({ error: "Trace could not be stored" });
    }
    throw err;
  }
  const webhookUrl = prefs["outboundWebhookUrl"];
  if (typeof webhookUrl === "string" && webhookUrl) fireWebhook(webhookUrl, trace, request.log);
  return reply.status(201).send(trace);
}

const TRACE_SORTS: TraceSort[] = ["recent", "latency", "cost", "tokens"];
const TRACE_STATUSES: TraceStatus[] = ["ok", "warn", "err"];
const LATENCY_BUCKETS: LatencyBucket[] = ["fast", "med", "slow", "verySlow"];

@Controller("/traces")
export class TracesController {
  @GET("/")
  async list(
    request: FastifyRequest<{
      Querystring: {
        limit?: string;
        offset?: string;
        provider?: string;
        model?: string;
        status?: string;
        latency?: string;
        from?: string;
        to?: string;
        q?: string;
        sort?: string;
        name?: string;
        env?: string;
        sessionId?: string;
        include?: string;
      };
    }>
  ) {
    const userId = request.user.userId;
    const parsedLimit = Number.parseInt(request.query.limit ?? "", 10);
    const parsedOffset = Number.parseInt(request.query.offset ?? "", 10);
    const limit = Number.isFinite(parsedLimit) ? Math.min(Math.max(parsedLimit, 1), 500) : 50;
    const offset = Number.isFinite(parsedOffset) ? Math.max(parsedOffset, 0) : 0;
    const provider = request.query.provider as TraceProvider | undefined;
    const model = request.query.model || undefined;
    const status = TRACE_STATUSES.includes(request.query.status as TraceStatus)
      ? (request.query.status as TraceStatus)
      : undefined;
    const latency = LATENCY_BUCKETS.includes(request.query.latency as LatencyBucket)
      ? (request.query.latency as LatencyBucket)
      : undefined;
    const from = request.query.from || undefined;
    const to = request.query.to || undefined;
    const q = request.query.q || undefined;
    const sort = TRACE_SORTS.includes(request.query.sort as TraceSort)
      ? (request.query.sort as TraceSort)
      : undefined;
    const name = request.query.name || undefined;
    const env = request.query.env || undefined;
    const sessionId = request.query.sessionId || undefined;
    const includeRaw = request.query.include === "raw";
    return listTraces({ limit, offset, provider, model, status, latency, from, to, q, sort, name, env, sessionId, includeRaw, userId });
  }

  /** Distinct trace names, environments and models - for filter dropdowns */
  @GET("/facets")
  async facets(request: FastifyRequest) {
    return listFacets(request.user.userId);
  }

  @GET("/:id")
  async getById(
    request: FastifyRequest<{ Params: { id: string } }>,
    reply: FastifyReply
  ) {
    const trace = await getTrace(request.params.id, request.user.userId);
    if (!trace) return reply.status(404).send({ error: "Trace not found" });
    return trace;
  }

  @POST(("/anthropic"), { config: { rateLimit: INGEST_RATE_LIMIT } })
  async ingestAnthropicLog(
    request: FastifyRequest<{ Body: AnthropicRawLog }>,
    reply: FastifyReply
  ) {
    return ingest(request, reply, parseAnthropicLog(request.body));
  }

  @POST(("/openai"), { config: { rateLimit: INGEST_RATE_LIMIT } })
  async ingestOpenAILog(
    request: FastifyRequest<{ Body: OpenAIRawLog }>,
    reply: FastifyReply
  ) {
    return ingest(request, reply, parseOpenAILog(request.body));
  }

  /**
   * Every other OpenAI-compatible provider (Groq, Gemini, Mistral, DeepSeek, xAI, OpenRouter,
   * Together, Fireworks, Perplexity, Cerebras, Ollama, Azure OpenAI) - same parser, recorded
   * under its own provider id.
   */
  @POST("/:provider", { config: { rateLimit: INGEST_RATE_LIMIT } })
  async ingestOpenAICompatibleLog(
    request: FastifyRequest<{ Params: { provider: string }; Body: OpenAIRawLog }>,
    reply: FastifyReply
  ) {
    const provider = request.params.provider as OpenAICompatibleProvider;
    if (!OPENAI_COMPATIBLE_PROVIDERS.includes(provider)) {
      return reply.status(404).send({ error: `Unknown provider "${request.params.provider}"` });
    }
    return ingest(request, reply, parseOpenAILog(request.body, { provider }));
  }

  @POST(("/vercel-ai"), { config: { rateLimit: INGEST_RATE_LIMIT } })
  async ingestVercelAILog(
    request: FastifyRequest<{ Body: VercelAIRawLog }>,
    reply: FastifyReply
  ) {
    return ingest(request, reply, parseVercelAILog(request.body));
  }

  @PATCH("/:id")
  async patch(
    request: FastifyRequest<{ Params: { id: string }; Body: { starred?: boolean } }>,
    reply: FastifyReply
  ) {
    if (typeof request.body?.starred !== "boolean") {
      return reply.status(400).send({ error: "starred must be a boolean" });
    }
    const trace = await setStarred(request.params.id, request.user.userId, request.body.starred);
    if (!trace) return reply.status(404).send({ error: "Trace not found" });
    return trace;
  }

  @POST("/:id/replay")
  async replay(
    request: FastifyRequest<{ Params: { id: string } }>,
    reply: FastifyReply
  ) {
    const original = await getTrace(request.params.id, request.user.userId);
    if (!original) return reply.status(404).send({ error: "Trace not found" });

    const result = await replayTrace(original);
    if (!result.success) return reply.status(422).send({ error: result.error });

    const trace = await insertTrace(result.trace, request.user.userId, original.id);
    return reply.status(201).send(trace);
  }

  @DELETE("/:id")
  async remove(
    request: FastifyRequest<{ Params: { id: string } }>,
    reply: FastifyReply
  ) {
    const deleted = await deleteTrace(request.params.id, request.user.userId);
    if (!deleted) return reply.status(404).send({ error: "Trace not found" });
    return reply.status(204).send();
  }

  @DELETE("/")
  async removeMany(
    request: FastifyRequest<{ Body: { ids?: string[] } }>,
    reply: FastifyReply
  ) {
    const ids = request.body?.ids;
    if (!Array.isArray(ids) || ids.length === 0) {
      return reply.status(400).send({ error: "ids must be a non-empty array" });
    }
    const deletedCount = await deleteTraces(ids, request.user.userId);
    return { deletedCount };
  }

  @GET("/:id/notes")
  async getNotes(
    request: FastifyRequest<{ Params: { id: string } }>,
    reply: FastifyReply
  ) {
    const trace = await getTrace(request.params.id, request.user.userId);
    if (!trace) return reply.status(404).send({ error: "Trace not found" });
    return listNotes(request.params.id, request.user.userId);
  }

  @POST("/:id/notes")
  async postNote(
    request: FastifyRequest<{ Params: { id: string }; Body: { body?: string } }>,
    reply: FastifyReply
  ) {
    const trace = await getTrace(request.params.id, request.user.userId);
    if (!trace) return reply.status(404).send({ error: "Trace not found" });
    const body = request.body?.body?.trim();
    if (!body) return reply.status(400).send({ error: "body is required" });
    const note = await addNote(request.params.id, request.user.userId, body);
    return reply.status(201).send(note);
  }
}
