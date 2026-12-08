import { describe, expect, it } from "vitest";
import { fmtUsd } from "../trace-format";

describe("fmtUsd", () => {
  it("shows zero as a real amount, not as 'almost free'", () => {
    // A trace that cost nothing used to render "<$0.0001" (#102).
    expect(fmtUsd(0)).toBe("$0.00");
  });

  it("keeps sub-cent precision for tiny but non-zero amounts", () => {
    expect(fmtUsd(0.00005)).toBe("<$0.0001");
    expect(fmtUsd(0.005)).toBe("$0.0050");
    expect(fmtUsd(0.5)).toBe("$0.500");
  });

  it("uses cents from one dollar up and an em dash for a missing value", () => {
    expect(fmtUsd(12.345)).toBe("$12.35");
    expect(fmtUsd(null)).toBe("—");
    expect(fmtUsd(undefined)).toBe("—");
  });
});
