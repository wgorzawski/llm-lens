import { describe, expect, it } from "vitest";
import { deserializeState, serializeState } from "../store";
import { TestBackend, demoSnapshot } from "./harness";

describe("saved state", () => {
  it("survives a save and load, and is dropped for another snapshot", async () => {
    const backend = await TestBackend.create();
    const token = await backend.login();
    const id = await backend.ingest(token, { prompt: "kept across reloads" });
    await backend.call("PATCH", "/users/me", { token, body: { displayName: "Renamed" } });

    const snapshot = demoSnapshot();
    const text = serializeState(backend.db.state, snapshot);
    const loaded = deserializeState(text, snapshot, backend.now());
    expect(loaded?.traces.map((t) => t.id)).toEqual([id]);
    expect(loaded?.users[0]?.displayName).toBe("Renamed");

    expect(deserializeState(text, { ...snapshot, exportedAt: "2027-01-01T00:00:00.000Z" }, backend.now())).toBeNull();
    expect(deserializeState("not json", snapshot, backend.now())).toBeNull();
  });
});
