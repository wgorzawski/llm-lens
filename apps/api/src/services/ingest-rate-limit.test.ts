import { describe, expect, it } from "vitest";
import Fastify from "fastify";
import rateLimit from "@fastify/rate-limit";
import {
  DEFAULT_INGEST_RATE_LIMIT_PER_MIN,
  INGEST_RATE_LIMIT,
  ingestRateLimitKey,
  ingestRateLimitPerMin,
} from "./ingest-rate-limit";

describe("ingestRateLimitPerMin", () => {
  it("reads a configured positive integer", () => {
    expect(ingestRateLimitPerMin("60")).toBe(60);
    expect(ingestRateLimitPerMin(" 90 ")).toBe(90);
  });

  it("falls back to the default instead of NaN for unusable values", () => {
    for (const raw of [undefined, "", "   ", "abc", "0", "-10"]) {
      expect(ingestRateLimitPerMin(raw)).toBe(DEFAULT_INGEST_RATE_LIMIT_PER_MIN);
    }
  });
});

/** A tiny server with the ingress route and a small budget, so the test stays fast */
async function buildServer(max = 2) {
  const app = Fastify();
  await app.register(rateLimit, { global: false });
  app.post(
    "/traces/anthropic",
    { config: { rateLimit: { ...INGEST_RATE_LIMIT, max } } },
    async () => ({ ok: true }),
  );
  await app.ready();
  return app;
}

const ingest = (app: Awaited<ReturnType<typeof buildServer>>, apiKey: string) =>
  app.inject({
    method: "POST",
    url: "/traces/anthropic",
    headers: { authorization: `Bearer ${apiKey}` },
    payload: {},
  });

describe("trace ingestion rate limit", () => {
  it("answers 429 with Retry-After once the budget is spent", async () => {
    const app = await buildServer(2);

    expect((await ingest(app, "llmlens_sk_first")).statusCode).toBe(200);
    expect((await ingest(app, "llmlens_sk_first")).statusCode).toBe(200);

    const limited = await ingest(app, "llmlens_sk_first");
    expect(limited.statusCode).toBe(429);
    expect(limited.headers["retry-after"]).toBeDefined();
    expect(Number(limited.headers["retry-after"])).toBeGreaterThan(0);

    await app.close();
  });

  it("gives each API key its own budget", async () => {
    const app = await buildServer(2);

    expect((await ingest(app, "llmlens_sk_one")).statusCode).toBe(200);
    expect((await ingest(app, "llmlens_sk_one")).statusCode).toBe(200);
    expect((await ingest(app, "llmlens_sk_one")).statusCode).toBe(429);

    // a second caller is unaffected by the first one's spent budget
    expect((await ingest(app, "llmlens_sk_two")).statusCode).toBe(200);

    await app.close();
  });
});

describe("ingestRateLimitKey", () => {
  const request = (authorization: string | undefined, ip = "203.0.113.7") =>
    ({ headers: authorization === undefined ? {} : { authorization }, ip }) as never;

  it("hashes the API key so the raw key never sits in the limiter's map", () => {
    const key = ingestRateLimitKey(request("Bearer llmlens_sk_secret"));
    expect(key.startsWith("key:")).toBe(true);
    expect(key).not.toContain("llmlens_sk_secret");
    // stable for the same key, different for another one
    expect(ingestRateLimitKey(request("Bearer llmlens_sk_secret"))).toBe(key);
    expect(ingestRateLimitKey(request("Bearer llmlens_sk_other"))).not.toBe(key);
  });

  it("falls back to the client IP for JWT callers", () => {
    expect(ingestRateLimitKey(request("Bearer eyJhbGciOi.jwt.token"))).toBe("ip:203.0.113.7");
    expect(ingestRateLimitKey(request(undefined))).toBe("ip:203.0.113.7");
  });
});
