// Hand-written OpenAPI 3.0 spec for the public REST API (#85). Route-derived
// specs would need JSON schemas on every controller; a static file is
// reviewable and covers the public surface first. Grows with the API - the
// /traces/notes, /replay and admin routes are intentionally absent.

const traceSchema = {
  type: "object",
  required: ["id", "timestamp", "messages", "usage", "metadata"],
  properties: {
    id: { type: "string" },
    timestamp: { type: "string", description: "ISO 8601" },
    messages: {
      type: "array",
      items: {
        type: "object",
        properties: {
          role: { type: "string", enum: ["user", "assistant", "system", "tool"] },
          content: {},
        },
      },
    },
    usage: {
      type: "object",
      properties: {
        inputTokens: { type: "integer" },
        outputTokens: { type: "integer" },
      },
    },
    metadata: {
      type: "object",
      properties: {
        provider: { type: "string" },
        model: { type: "string" },
        status: { type: "string" },
        durationMs: { type: "integer" },
        costUsd: { type: "number" },
        env: { type: "string" },
        systemPrompt: { type: "string" },
      },
    },
    starred: { type: "boolean" },
    replayOf: { type: "string" },
  },
};

const authHeader = [{ bearerFormat: "llmlens_sk_… API key or JWT" }];

export function openapiSpec(): Record<string, unknown> {
  return {
    openapi: "3.0.3",
    info: {
      title: "LLM Lens API",
      description:
        "Ingest and query LLM traces. Send with an API key (`Authorization: Bearer llmlens_sk_…`, scope `write`), read with the same key (scope `read`) or a signed-in JWT.",
      version: "1.0.0",
    },
    servers: [{ url: "/api" }],
    components: {
      securitySchemes: {
        apiKeyOrJwt: { type: "http", scheme: "bearer", description: "An `llmlens_sk_…` API key or a JWT from /auth/login." },
      },
      schemas: { UnifiedTrace: traceSchema },
    },
    paths: {
      "/traces/anthropic": {
        post: {
          summary: "Ingest an Anthropic log",
          security: authHeader,
          requestBody: { required: true, content: { "application/json": { schema: { type: "object" } } } },
          responses: {
            "200": { description: "Stored", content: { "application/json": { schema: { $ref: "#/components/schemas/UnifiedTrace" } } } },
            "401": { description: "Invalid API key or token" },
            "422": { description: "Log failed to parse" },
            "429": { description: "Rate limited (see INGEST_RATE_LIMIT_PER_MIN)" },
          },
        },
      },
      "/traces/openai": {
        post: {
          summary: "Ingest an OpenAI log",
          security: authHeader,
          requestBody: { required: true, content: { "application/json": { schema: { type: "object" } } } },
          responses: {
            "200": { description: "Stored", content: { "application/json": { schema: { $ref: "#/components/schemas/UnifiedTrace" } } } },
            "422": { description: "Log failed to parse" },
            "429": { description: "Rate limited" },
          },
        },
      },
      "/traces/{provider}": {
        post: {
          summary: "Ingest a log from any OpenAI-compatible provider",
          description: "Groq, Gemini, Mistral, DeepSeek, xAI, OpenRouter, Together, Fireworks, Perplexity, Cerebras, Ollama, Azure OpenAI - same parser, recorded under its own provider id.",
          security: authHeader,
          parameters: [{ name: "provider", in: "path", required: true, schema: { type: "string" } }],
          requestBody: { required: true, content: { "application/json": { schema: { type: "object" } } } },
          responses: {
            "200": { description: "Stored", content: { "application/json": { schema: { $ref: "#/components/schemas/UnifiedTrace" } } } },
            "404": { description: "Unknown provider" },
            "422": { description: "Log failed to parse" },
          },
        },
      },
      "/traces": {
        get: {
          summary: "List traces",
          security: authHeader,
          parameters: [
            { name: "limit", in: "query", schema: { type: "integer", minimum: 1, maximum: 500, default: 50 } },
            { name: "offset", in: "query", schema: { type: "integer", minimum: 0 } },
            { name: "provider", in: "query", schema: { type: "string" } },
            { name: "model", in: "query", schema: { type: "string" } },
            { name: "status", in: "query", schema: { type: "string" } },
            { name: "latency", in: "query", schema: { type: "string", description: "ok | warn | slow" } },
            { name: "from", in: "query", schema: { type: "string", description: "ISO 8601 lower bound" } },
            { name: "to", in: "query", schema: { type: "string", description: "ISO 8601 upper bound" } },
            { name: "q", in: "query", schema: { type: "string", description: "Full-text query" } },
            { name: "sort", in: "query", schema: { type: "string", description: "recent | cost | latency | tokens" } },
          ],
          responses: {
            "200": {
              description: "A page of traces with the total count",
              content: {
                "application/json": {
                  schema: {
                    type: "object",
                    properties: {
                      traces: { type: "array", items: { $ref: "#/components/schemas/UnifiedTrace" } },
                      total: { type: "integer" },
                      limit: { type: "integer" },
                      offset: { type: "integer" },
                    },
                  },
                },
              },
            },
          },
        },
      },
      "/traces/{id}": {
        get: {
          summary: "Fetch one trace",
          security: authHeader,
          parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }],
          responses: {
            "200": { description: "The trace", content: { "application/json": { schema: { $ref: "#/components/schemas/UnifiedTrace" } } } },
            "404": { description: "Trace not found" },
          },
        },
      },
    },
  };
}
