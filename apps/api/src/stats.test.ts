import { describe, expect, it } from "vitest";
import { MAX_DELTA_PCT, deltaPct } from "./stats";

describe("deltaPct", () => {
  it("computes a plain percentage change", () => {
    expect(deltaPct(150, 100)).toBeCloseTo(50);
    expect(deltaPct(50, 100)).toBeCloseTo(-50);
    expect(deltaPct(100, 100)).toBe(0);
  });

  it("returns null when the prior period is empty, with or without data now", () => {
    expect(deltaPct(12, 0)).toBeNull();
    expect(deltaPct(0, 0)).toBeNull();
  });

  it("caps a huge gain from a tiny prior value at the positive cap", () => {
    // 1 request against 0.0001 behaves like "new": +999,900%
    expect(deltaPct(1, 0.0001)).toBe(MAX_DELTA_PCT);
    expect(deltaPct(0.5, 1e-9)).toBe(MAX_DELTA_PCT);
  });

  it("caps a huge drop at the negative cap", () => {
    expect(deltaPct(-1_000, 1)).toBe(-MAX_DELTA_PCT);
    expect(deltaPct(-0.5, 0.001)).toBe(-MAX_DELTA_PCT);
  });

  it("leaves values inside the cap untouched", () => {
    expect(deltaPct(1_098, 100)).toBeCloseTo(998);
    expect(deltaPct(1, 1)).toBe(0);
  });
});
