import { describe, it, expect, afterEach } from "vitest";
import { computeCost, computeCostDetailed, findPrice, setPricingOverrides } from "../pricing.js";

describe("pricing", () => {
  afterEach(() => setPricingOverrides({}));

  it("prices plain input and output tokens", () => {
    expect(computeCost("claude-sonnet-4-6", 1_000_000, 1_000_000)).toBeCloseTo(18);
    expect(computeCost("gpt-4o-mini", 1_000_000, 0)).toBeCloseTo(0.15);
  });

  it("bills cache reads and writes at their own rates", () => {
    const cost = computeCostDetailed("claude-sonnet-4-6", {
      inputTokens: 1_000_000,
      outputTokens: 0,
      cacheReadTokens: 1_000_000,
      cacheWriteTokens: 1_000_000,
    });
    expect(cost).toBeCloseTo(3 + 0.3 + 3.75);
  });

  it("uses base prices for dates without explicit snapshot prices", () => {
    expect(findPrice("claude-haiku-4-5-20251001")).toEqual(findPrice("claude-haiku-4-5"));
    expect(findPrice("gpt-4o-2024-11-20")).toEqual(findPrice("gpt-4o"));
  });

  it("understands vendor-prefixed gateway ids (OpenRouter)", () => {
    expect(findPrice("anthropic/claude-sonnet-4.6", "openrouter")).toEqual(findPrice("claude-sonnet-4-6"));
    expect(findPrice("openai/gpt-4o-mini", "openrouter")).toEqual(findPrice("gpt-4o-mini"));
  });

  it.each([
    ["openai/gpt-4.1", "gpt-4.1"],
    ["openai/gpt-4.1-mini", "gpt-4.1-mini"],
    ["claude-opus-4-20250514", "claude-opus-4"],
    ["o1-pro-2025-03-19", "o1-pro"],
    ["gpt-5-mini-2025-08-07", "gpt-5-mini"],
  ])("matches %s to %s before falling back to a prefix", (id, base) => {
    expect(findPrice(base)).toBeDefined();
    expect(findPrice(id)).toEqual(findPrice(base));
  });

  it("keeps an explicitly priced snapshot ahead of the base model", () => {
    expect(findPrice("openai/gpt-4o-2024-05-13", "openrouter")).toEqual({ in: 5, out: 15 });
  });

  it("looks up provider overrides for normalized aliases", () => {
    setPricingOverrides({ "openrouter:gpt-4.1": { in: 7, out: 11 } });
    expect(findPrice("openai/gpt-4.1-2025-04-14", "openrouter")).toEqual({ in: 7, out: 11 });
  });

  it("prices Groq models from the Groq table", () => {
    expect(computeCost("openai/gpt-oss-20b", 1_000_000, 1_000_000, "groq")).toBeCloseTo(0.375);
  });

  it("treats local Ollama and LM Studio models as free and unknown models as 0", () => {
    expect(computeCost("llama3.2", 1000, 1000, "ollama")).toBe(0);
    expect(computeCost("qwen2.5-7b-instruct", 1000, 1000, "lmstudio")).toBe(0);
    expect(computeCost("some-unknown-model", 1000, 1000)).toBe(0);
  });

  it("still lets a price override win for a local provider", () => {
    setPricingOverrides({ "lmstudio:priced-local": { in: 1, out: 2 } });
    expect(computeCost("priced-local", 1_000_000, 1_000_000, "lmstudio")).toBeCloseTo(3);
  });

  it("lets overrides win, globally or per provider", () => {
    setPricingOverrides({ "my-model": { in: 1, out: 2 }, "together:my-model": { in: 10, out: 20 } });
    expect(computeCost("my-model", 1_000_000, 1_000_000)).toBeCloseTo(3);
    expect(computeCost("my-model", 1_000_000, 1_000_000, "together")).toBeCloseTo(30);
  });
});
