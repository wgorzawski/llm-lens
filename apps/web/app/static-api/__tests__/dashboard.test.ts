import { describe, expect, it } from "vitest";
import { MAX_DELTA_PCT, delta, percentile, type DashboardV2 } from "../repo/dashboard";
import { TestBackend } from "./harness";

describe("percentile", () => {
  it("uses the nearest rank and is 0 for no values", () => {
    expect(percentile([], 50)).toBe(0);
    expect(percentile([1, 2, 3, 4], 50)).toBe(2);
    expect(percentile([5, 1, 9], 95)).toBe(9);
  });
});

// The demo mirrors deltaPct in apps/api/src/stats.ts; these cases are the same as
// apps/api/src/stats.test.ts so the two copies cannot drift apart silently.
describe("delta", () => {
  it("computes a plain percentage change", () => {
    expect(delta(150, 100)).toBeCloseTo(50);
    expect(delta(50, 100)).toBeCloseTo(-50);
    expect(delta(100, 100)).toBe(0);
  });

  it("returns null when the prior period is empty, with or without data now", () => {
    expect(delta(12, 0)).toBeNull();
    expect(delta(0, 0)).toBeNull();
  });

  it("caps a huge gain from a tiny prior value at the positive cap", () => {
    expect(delta(1, 0.0001)).toBe(MAX_DELTA_PCT);
    expect(delta(0.5, 1e-9)).toBe(MAX_DELTA_PCT);
  });

  it("caps a huge drop at the negative cap", () => {
    expect(delta(-1_000, 1)).toBe(-MAX_DELTA_PCT);
    expect(delta(-0.5, 0.001)).toBe(-MAX_DELTA_PCT);
  });
});

describe("dashboard aggregates", () => {
  it("sums requests, spend, errors and per-model rows for the range", async () => {
    const backend = await TestBackend.create();
    const token = await backend.login();
    await backend.ingest(token, { durationMs: 200, minutesAgo: 5 });
    await backend.ingest(token, { durationMs: 400, minutesAgo: 50 });
    await backend.ingest(token, { model: "claude-sonnet-4-6", durationMs: 2_000, minutesAgo: 90 });
    await backend.ingest(token, { durationMs: 300, minutesAgo: 3 * 24 * 60 });

    const day = await backend.call<DashboardV2>("GET", "/orgs/me/stats", { token, query: { range: "24h" } });
    expect(day.body.kpis.requests).toBe(3);
    expect(day.body.kpis.spend).toBeGreaterThan(0);
    expect(day.body.models.map((m) => [m.model, m.requests])).toEqual(
      expect.arrayContaining([["claude-haiku-4-5", 2], ["claude-sonnet-4-6", 1]]),
    );
    expect(day.body.series.reqs.reduce((a, b) => a + b, 0)).toBe(3);

    const hour = await backend.call<DashboardV2>("GET", "/orgs/me/stats", { token, query: { range: "1h" } });
    expect(hour.body.kpis.requests).toBe(2);

    const week = await backend.call<DashboardV2>("GET", "/orgs/me/stats", { token, query: { range: "7d" } });
    expect(week.body.kpis.requests).toBe(4);
    expect(week.body.totals.traceCount).toBe(4);
  });
});
