import { describe, expect, it } from "vitest";
import { useRequest } from "../useRequest";

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe("useRequest", () => {
  it("ignores a slower earlier call that resolves after a newer call started", async () => {
    const req = useRequest();
    const slow = deferred<string>();
    const fast = deferred<string>();

    const p1 = req.run(() => slow.promise);
    expect(req.pending.value).toBe(true);

    const p2 = req.run(() => fast.promise);
    expect(req.pending.value).toBe(true);

    // Slow older call finishes first — must not return data or clear pending while newer call is in flight
    slow.resolve("stale");
    expect(await p1).toBeUndefined();
    expect(req.pending.value).toBe(true);
    expect(req.error.value).toBeNull();

    fast.resolve("fresh");
    expect(await p2).toBe("fresh");
    expect(req.pending.value).toBe(false);
    expect(req.error.value).toBeNull();
  });

  it("ignores an older call that finishes after a newer call already completed", async () => {
    const req = useRequest();
    const slow = deferred<string>();
    const fast = deferred<string>();

    const p1 = req.run(() => slow.promise);
    const p2 = req.run(() => fast.promise);

    fast.resolve("fresh");
    expect(await p2).toBe("fresh");
    expect(req.pending.value).toBe(false);

    slow.resolve("stale");
    expect(await p1).toBeUndefined();
    expect(req.pending.value).toBe(false);
    expect(req.error.value).toBeNull();
  });

  it("does not let a stale rejection overwrite error or pending of a newer call", async () => {
    const req = useRequest();
    const slow = deferred<string>();
    const fast = deferred<string>();

    const p1 = req.run(() => slow.promise);
    const p2 = req.run(() => fast.promise);

    slow.reject(new Error("stale failure"));
    expect(await p1).toBeUndefined();
    expect(req.error.value).toBeNull();
    expect(req.pending.value).toBe(true);

    fast.resolve("ok");
    expect(await p2).toBe("ok");
    expect(req.error.value).toBeNull();
    expect(req.pending.value).toBe(false);
  });

  it("records the error when the latest call rejects", async () => {
    const req = useRequest();
    const result = await req.run(() => Promise.reject(new Error("boom")));
    expect(result).toBeUndefined();
    expect(req.error.value).toBe("boom");
    expect(req.pending.value).toBe(false);
  });
});
