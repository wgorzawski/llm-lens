import { beforeEach, describe, expect, it } from "vitest";
import { instrumentAnthropic } from "./anthropic.js";

type Params = Record<string, unknown>;
type Sent = { url: string; body: Params };
type FakeClient = {
  messages: {
    create: (params: Params, options?: unknown) => unknown;
  };
};

let sent: Sent[] = [];
let lensDown = false;
let lensStatus = 201;

function makeClient(
  create: FakeClient["messages"]["create"] = async () => ({ id: "msg_1", content: [] }),
  config: Record<string, unknown> = {},
) {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input.toString();
    if (!url.startsWith("http://lens.test")) throw new Error(`unexpected URL: ${url}`);
    if (lensDown) throw new Error("ECONNREFUSED");
    sent.push({ url, body: JSON.parse(String(init?.body)) as Params });
    return new Response("{}", { status: lensStatus });
  });

  const client = { messages: { create } };
  instrumentAnthropic(client as never, {
    apiUrl: "http://lens.test",
    apiKey: "k",
    metadata: { env: "test", tags: ["base"] },
    ...config,
  });
  return { client, restore: () => (globalThis.fetch = originalFetch) };
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 20));

describe("instrumentAnthropic", () => {
  beforeEach(() => {
    sent = [];
    lensDown = false;
    lensStatus = 201;
  });

  it("returns a successful messages.create result and sends an Anthropic trace", async () => {
    const response = { id: "msg_1", role: "assistant", content: [{ type: "text", text: "Hello" }] };
    const { client, restore } = makeClient(async () => response);

    const result = await client.messages.create({
      model: "claude-3-5-sonnet-latest",
      max_tokens: 32,
      messages: [{ role: "user", content: "Hi" }],
    });
    await flush();
    restore();

    expect(result).toBe(response);
    expect(sent).toHaveLength(1);
    expect(sent[0].url).toBe("http://lens.test/api/traces/anthropic");
    expect(sent[0].body.request).toEqual({
      model: "claude-3-5-sonnet-latest",
      max_tokens: 32,
      messages: [{ role: "user", content: "Hi" }],
    });
    expect(sent[0].body.response).toEqual(response);
    expect(sent[0].body.error).toBeUndefined();
    expect(typeof sent[0].body.timestamp).toBe("number");
    expect(typeof sent[0].body.durationMs).toBe("number");
  });

  it("sends failed calls as error traces and preserves the rejection", async () => {
    const failure = { status: 429, message: "Rate limit reached", error: { type: "rate_limit_error", code: "rate_limit_exceeded" } };
    const { client, restore } = makeClient(async () => {
      throw failure;
    });

    const result = await client.messages.create({ model: "m", max_tokens: 1, messages: [] }).catch((error) => error);
    await flush();
    restore();

    expect(result).toBe(failure);
    expect(sent).toHaveLength(1);
    expect(sent[0].body.error).toEqual({
      status: 429,
      message: "Rate limit reached",
      code: "rate_limit_exceeded",
      type: "rate_limit_error",
    });
    expect(sent[0].body.response).toBeUndefined();
  });

  it("passes stream calls through untouched without submitting a trace", async () => {
    const stream = { [Symbol.asyncIterator]: async function* () {} };
    const create = (params: Params) => {
      expect(params.stream).toBe(true);
      return stream;
    };
    const { client, restore } = makeClient(create);

    const result = client.messages.create({ model: "m", max_tokens: 1, messages: [], stream: true });
    await flush();
    restore();

    expect(result).toBe(stream);
    expect(sent).toHaveLength(0);
  });

  it("merges static metadata with per-call context in the trace", async () => {
    const { client, restore } = makeClient(async () => ({ id: "msg_2" }), {
      metadata: { env: "production", name: "static", tags: ["base"] },
      context: () => ({ name: "checkout", sessionId: "session-1" }),
    });

    await client.messages.create({ model: "m", max_tokens: 1, messages: [] });
    await flush();
    restore();

    expect(sent).toHaveLength(1);
    expect(sent[0].body.metadata).toEqual({
      env: "production",
      name: "checkout",
      tags: ["base"],
      sessionId: "session-1",
    });
  });

  it("reports a 429 from the collector through onError, once, with the status", async () => {
    lensStatus = 429;
    const errors: unknown[] = [];
    const original = { id: "msg_4" };
    const { client, restore } = makeClient(async () => original, {
      onError: (error: unknown) => errors.push(error),
    });

    const result = await client.messages.create({ model: "m", max_tokens: 1, messages: [] });
    await flush();
    restore();

    expect(result).toBe(original);
    expect(sent).toHaveLength(1);
    expect(errors).toHaveLength(1);
    expect(String((errors[0] as Error).message)).toContain("HTTP 429");
  });

  it("does not affect the original call when trace submission fails", async () => {
    lensDown = true;
    const errors: unknown[] = [];
    const original = { id: "msg_3" };
    const { client, restore } = makeClient(async () => original, {
      onError: (error: unknown) => errors.push(error),
    });

    const result = await client.messages.create({ model: "m", max_tokens: 1, messages: [] });
    await flush();
    restore();

    expect(result).toBe(original);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toBeInstanceOf(Error);
  });
});
