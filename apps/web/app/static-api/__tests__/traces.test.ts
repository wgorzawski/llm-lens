import type { UnifiedTrace } from "@llm-lens/types";
import { beforeEach, describe, expect, it } from "vitest";
import type { ListResult } from "../repo/traces";
import { TestBackend, anthropicPayload } from "./harness";

interface Seeded {
  backend: TestBackend;
  token: string;
  ids: { fast: string; slow: string; sonnet: string };
}

async function seed(): Promise<Seeded> {
  const backend = await TestBackend.create();
  const token = await backend.login();
  const fast = await backend.ingest(token, { prompt: "Refund the duplicate charge please", durationMs: 300, minutesAgo: 30 });
  const slow = await backend.ingest(token, { prompt: "Summarize the quarterly report", durationMs: 6_000, outputTokens: 900, minutesAgo: 20 });
  const sonnet = await backend.ingest(token, { model: "claude-sonnet-4-6", prompt: "Write a haiku", durationMs: 1_000, minutesAgo: 10 });
  return { backend, token, ids: { fast, slow, sonnet } };
}

async function list(s: Seeded, query: Record<string, string> = {}): Promise<string[]> {
  const res = await s.backend.call<ListResult>("GET", "/traces", { token: s.token, query });
  expect(res.status).toBe(200);
  return res.body.traces.map((t) => t.id);
}

describe("trace list filters", () => {
  let s: Seeded;
  beforeEach(async () => {
    s = await seed();
  });

  it("lists newest first by default", async () => {
    expect(await list(s)).toEqual([s.ids.sonnet, s.ids.slow, s.ids.fast]);
  });

  it("filters by model, status and latency bucket", async () => {
    expect(await list(s, { model: "claude-sonnet-4-6" })).toEqual([s.ids.sonnet]);
    expect(await list(s, { status: "warn" })).toEqual([s.ids.slow]);
    expect(await list(s, { latency: "fast" })).toEqual([s.ids.fast]);
    expect(await list(s, { latency: "verySlow" })).toEqual([s.ids.slow]);
  });

  it("searches the first user message and the model by word prefix", async () => {
    expect(await list(s, { q: "dupl" })).toEqual([s.ids.fast]);
    expect(await list(s, { q: "sonnet" })).toEqual([s.ids.sonnet]);
    expect(await list(s, { q: "nothing-like-this" })).toEqual([]);
  });

  it("sorts by latency and pages with total", async () => {
    const res = await s.backend.call<ListResult>("GET", "/traces", { token: s.token, query: { sort: "latency", limit: "2", offset: "1" } });
    expect(res.body.total).toBe(3);
    expect(res.body.traces.map((t) => t.id)).toEqual([s.ids.sonnet, s.ids.fast]);
  });

  it("filters by time range", async () => {
    const from = new Date(s.backend.now() - 15 * 60_000).toISOString();
    expect(await list(s, { from })).toEqual([s.ids.sonnet]);
  });

  it("returns model facets", async () => {
    const res = await s.backend.call<{ models: Array<{ model: string; count: number }> }>("GET", "/traces/facets", { token: s.token });
    expect(res.body.models).toEqual([{ model: "claude-haiku-4-5", count: 2 }, { model: "claude-sonnet-4-6", count: 1 }]);
  });
});

describe("ingest and trace actions", () => {
  let s: Seeded;
  beforeEach(async () => {
    s = await seed();
  });

  it("stores the parsed trace with cost and status", async () => {
    const res = await s.backend.call<UnifiedTrace>("GET", `/traces/${s.ids.slow}`, { token: s.token });
    expect(res.body.metadata.provider).toBe("anthropic");
    expect(res.body.usage.outputTokens).toBe(900);
    expect(res.body.metadata.costUsd).toBeGreaterThan(0);
    expect(res.body.starred).toBe(false);
  });

  it("rejects a malformed payload with 422 and a duplicate id with 409", async () => {
    const bad = await s.backend.call("POST", "/traces/anthropic", { token: s.token, body: { request: {} } });
    expect(bad.status).toBe(422);
    const payload = anthropicPayload({ id: "msg_dup" }, s.backend.now());
    expect((await s.backend.call("POST", "/traces/anthropic", { token: s.token, body: payload })).status).toBe(200);
    expect((await s.backend.call("POST", "/traces/anthropic", { token: s.token, body: payload })).status).toBe(409);
  });

  it("masks PII when the preference is on", async () => {
    await s.backend.call("PATCH", "/users/me/preferences", { token: s.token, body: { maskPII: true } });
    const id = await s.backend.ingest(s.token, { prompt: "Mail me at jane.doe@example.com" });
    const res = await s.backend.call<UnifiedTrace>("GET", `/traces/${id}`, { token: s.token });
    expect(JSON.stringify(res.body.messages)).not.toContain("jane.doe@example.com");
  });

  it("stars, notes, replays and deletes", async () => {
    const starred = await s.backend.call<UnifiedTrace>("PATCH", `/traces/${s.ids.fast}`, { token: s.token, body: { starred: true } });
    expect(starred.body.starred).toBe(true);

    await s.backend.call("POST", `/traces/${s.ids.fast}/notes`, { token: s.token, body: { body: "looks fine" } });
    const notes = await s.backend.call<Array<{ body: string }>>("GET", `/traces/${s.ids.fast}/notes`, { token: s.token });
    expect(notes.body.map((n) => n.body)).toEqual(["looks fine"]);

    const replay = await s.backend.call<UnifiedTrace>("POST", `/traces/${s.ids.fast}/replay`, { token: s.token, body: {} });
    expect(replay.body.metadata.tags).toContain("simulated-replay");
    const stored = await s.backend.call<UnifiedTrace>("GET", `/traces/${replay.body.id}`, { token: s.token });
    expect(stored.body.replayOf).toBe(s.ids.fast);

    expect((await s.backend.call("DELETE", `/traces/${s.ids.fast}`, { token: s.token })).status).toBe(200);
    expect((await s.backend.call("GET", `/traces/${s.ids.fast}`, { token: s.token })).status).toBe(404);
  });

  it("answers unknown routes and missing auth like the API", async () => {
    expect((await s.backend.call("GET", "/nope", { token: s.token })).status).toBe(404);
    expect((await s.backend.call("GET", "/traces")).status).toBe(401);
  });
});
