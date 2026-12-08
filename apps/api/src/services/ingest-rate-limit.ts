import { createHash } from "node:crypto";
import type { FastifyRequest } from "fastify";

/** Requests per minute per caller when `INGEST_RATE_LIMIT_PER_MIN` is unset or unusable */
export const DEFAULT_INGEST_RATE_LIMIT_PER_MIN = 120;

/**
 * Read `INGEST_RATE_LIMIT_PER_MIN`.
 *
 * `parseInt(process.env.X ?? "120", 10)` alone turns an invalid value into `NaN`,
 * which would leave the ingestion endpoints either unlimited or broken. Anything
 * that is not a positive integer therefore falls back to the default.
 */
export function ingestRateLimitPerMin(raw: string | undefined): number {
  const value = Number.parseInt((raw ?? "").trim(), 10);
  return Number.isInteger(value) && value > 0 ? value : DEFAULT_INGEST_RATE_LIMIT_PER_MIN;
}

/**
 * Rate-limit key for trace ingestion: the API key when the caller uses one - hashed,
 * so the raw key never sits in the limiter's map - and the client IP for JWT callers.
 */
export function ingestRateLimitKey(request: FastifyRequest): string {
  const auth = request.headers.authorization ?? "";
  if (auth.startsWith("Bearer llmlens_sk_")) {
    return "key:" + createHash("sha256").update(auth).digest("hex");
  }
  return "ip:" + request.ip;
}

/**
 * Per-route config for `@fastify/rate-limit` on the trace ingestion endpoints: a
 * retry loop must not be able to flood the store (#84). 429 answers carry the
 * plugin's `Retry-After` header.
 */
export const INGEST_RATE_LIMIT = {
  max: ingestRateLimitPerMin(process.env["INGEST_RATE_LIMIT_PER_MIN"]),
  timeWindow: "1 minute",
  keyGenerator: ingestRateLimitKey,
};
