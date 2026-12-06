import { beforeEach, describe, expect, it } from "vitest";
import type { ApiKeyPublic, CreateApiKeyResult } from "../repo/keys";
import { TestBackend, anthropicPayload } from "./harness";

describe("API keys", () => {
  let backend: TestBackend;
  let token: string;
  beforeEach(async () => {
    backend = await TestBackend.create();
    token = await backend.login();
  });

  it("creates a key that can ingest with its environment, and lists it masked", async () => {
    const created = await backend.call<CreateApiKeyResult>("POST", "/keys", { token, body: { name: "ci-runner", env: "ci" } });
    expect(created.body.key).toMatch(/^llmlens_sk_ci_/);

    const ingested = await backend.call<{ metadata: { env?: string } }>("POST", "/traces/anthropic", {
      token: created.body.key,
      body: anthropicPayload({}, backend.now()),
    });
    expect(ingested.status).toBe(200);
    expect(ingested.body.metadata.env).toBe("ci");

    const keys = await backend.call<ApiKeyPublic[]>("GET", "/keys", { token });
    expect(keys.body).toHaveLength(1);
    expect(JSON.stringify(keys.body)).not.toContain(created.body.key);
  });

  it("validates input", async () => {
    expect((await backend.call("POST", "/keys", { token, body: {} })).status).toBe(400);
    expect((await backend.call("POST", "/keys", { token, body: { name: "x", env: "moon" } })).status).toBe(400);
  });

  it("stops accepting a key once it is disabled, rotated or revoked", async () => {
    const created = await backend.call<CreateApiKeyResult>("POST", "/keys", { token, body: { name: "app" } });
    const { id, key } = created.body;
    const ingest = (apiKey: string): Promise<{ status: number }> =>
      backend.call("POST", "/traces/anthropic", { token: apiKey, body: anthropicPayload({}, backend.now()) });

    await backend.call("PATCH", `/keys/${id}`, { token, body: { status: "disabled" } });
    expect((await ingest(key)).status).toBe(401);
    await backend.call("PATCH", `/keys/${id}`, { token, body: { status: "active" } });

    const rotated = await backend.call<CreateApiKeyResult>("POST", `/keys/${id}/rotate`, { token });
    expect((await ingest(key)).status).toBe(401);
    expect((await ingest(rotated.body.key)).status).toBe(200);

    await backend.call("DELETE", `/keys/${id}`, { token });
    expect((await ingest(rotated.body.key)).status).toBe(401);
  });

  it("does not let an API key manage keys", async () => {
    const created = await backend.call<CreateApiKeyResult>("POST", "/keys", { token, body: { name: "app" } });
    expect((await backend.call("GET", "/keys", { token: created.body.key })).status).toBe(403);
  });
});
