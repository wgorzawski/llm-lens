import { describe, expect, it } from "vitest";
import { offsetAfterDelete } from "../useTraces";

describe("offsetAfterDelete", () => {
  it("steps back a page when remaining is an exact multiple of limit", () => {
    // 21 traces total, limit 20 -> page 2 (offset 20) has 1 item; deleting it leaves 20 (1 full page)
    expect(offsetAfterDelete(20, 21, 20, 1)).toBe(0);
    // 41 traces total, limit 20 -> page 3 (offset 40) has 1 item; deleting it leaves 40 (page 2 = offset 20)
    expect(offsetAfterDelete(40, 41, 20, 1)).toBe(20);
  });

  it("returns 0 when deleting the only remaining item(s)", () => {
    expect(offsetAfterDelete(0, 1, 20, 1)).toBe(0);
    expect(offsetAfterDelete(0, 5, 20, 5)).toBe(0);
    expect(offsetAfterDelete(20, 20, 20, 25)).toBe(0);
  });

  it("keeps the current offset when deleting from a middle page", () => {
    // 65 total, limit 20, on page 2 (offset 20), delete 5 -> 60 left (last page offset 40 >= 20)
    expect(offsetAfterDelete(20, 65, 20, 5)).toBe(20);
    // 50 total, limit 20, on page 1 (offset 0), delete 1 -> stays at 0
    expect(offsetAfterDelete(0, 50, 20, 1)).toBe(0);
  });

  it("clamps to the new last page when bulk-deleting multiple pages from the end", () => {
    // 85 total, limit 20, on page 5 (offset 80), delete 45 -> 40 left (last page offset 20)
    expect(offsetAfterDelete(80, 85, 20, 45)).toBe(20);
  });
});
