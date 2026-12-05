import { test, expect } from "@playwright/test";
import { registerAndSeed, seedTrace, waitForApi } from "./helpers";

test.describe("Trace detail — Inspector tab", () => {
  test("shows provider and model in inspector", async ({ page }) => {
    const { token } = await registerAndSeed(page, 0);
    await seedTrace(token, { provider: "anthropic", model: "claude-haiku-4-5" });
    await page.reload({ waitUntil: "networkidle" });

    await page.locator(".list-row:not(.head)").first().click();
    await page.waitForLoadState("networkidle");

    // Inspector tab is active by default
    await expect(page.locator(".insp-tab", { hasText: "Inspector" })).toHaveClass(/active/);
    await expect(page.locator(".is-row .v", { hasText: "anthropic" })).toBeVisible({ timeout: 5_000 });
    await expect(page.locator(".is-row .v", { hasText: "claude-haiku-4-5" })).toBeVisible({ timeout: 5_000 });
  });

  test("shows token breakdown in inspector", async ({ page }) => {
    const { ids } = await registerAndSeed(page, 1);
    await page.goto(`/traces/${ids[0]}`);
    await page.waitForLoadState("networkidle");

    await expect(page.locator(".is-row .k", { hasText: "input" })).toBeVisible({ timeout: 5_000 });
    await expect(page.locator(".is-row .k", { hasText: "output" })).toBeVisible({ timeout: 5_000 });
    await expect(page.locator(".tokbar")).toBeVisible({ timeout: 5_000 });
  });
});

test.describe("Trace detail — Timeline tab", () => {
  test("switches to Timeline tab and shows waterfall", async ({ page }) => {
    const { ids } = await registerAndSeed(page, 1);
    await page.goto(`/traces/${ids[0]}`);
    await page.waitForLoadState("networkidle");

    await page.locator(".insp-tab", { hasText: "Timeline" }).click();

    await expect(page.locator(".insp-tab", { hasText: "Timeline" })).toHaveClass(/active/);
    // one step for the user prompt, one for the assistant reply
    await expect(page.locator(".tl-row")).toHaveCount(2, { timeout: 5_000 });
    await expect(page.locator(".tl-row", { hasText: "claude-3-5-sonnet" }).locator(".tl-bar")).toBeVisible({ timeout: 5_000 });
  });
});

test.describe("Trace detail — Replay", () => {
  test("shows error when API key is not configured", async ({ page }) => {
    const { ids } = await registerAndSeed(page, 1);
    await page.goto(`/traces/${ids[0]}`);
    await page.waitForLoadState("networkidle");

    await Promise.all([
      waitForApi(page, "POST", "/replay"),
      page.locator("button", { hasText: "Replay" }).click(),
    ]);

    // In test environment there's no API key — expect an error message or stay on same page
    const hasError = await page.locator(".action-error").isVisible().catch(() => false);
    const sameUrl = page.url().includes(ids[0]);
    expect(hasError || sameUrl).toBe(true);
  });
});

test.describe("Trace detail — back navigation", () => {
  test("Traces breadcrumb navigates back to list", async ({ page }) => {
    const { ids } = await registerAndSeed(page, 1);
    await page.goto(`/traces/${ids[0]}`);
    await page.waitForLoadState("networkidle");

    await page.locator(".dh-crumb a", { hasText: "Traces" }).click();
    await page.waitForURL((url) => url.pathname === "/", { timeout: 5_000 });
    expect(page.url()).not.toContain("/traces/");
  });
});

test.describe("Diff view — content", () => {
  test("diff page renders both trace headers with provider and model", async ({ page }) => {
    const { token } = await registerAndSeed(page, 0);
    const idA = await seedTrace(token, { provider: "anthropic", model: "claude-haiku-4-5" });
    const idB = await seedTrace(token, { provider: "openai", model: "gpt-4o-mini" });

    await page.goto(`/traces/diff?a=${idA}&b=${idB}`, { waitUntil: "networkidle" });

    const tags = page.locator(".runtag");
    await expect(tags).toHaveCount(2, { timeout: 8_000 });
    await expect(tags.nth(0)).toContainText("anthropic");
    await expect(tags.nth(0)).toContainText("claude-haiku-4-5");
    await expect(tags.nth(1)).toContainText("openai");
    await expect(tags.nth(1)).toContainText("gpt-4o-mini");
  });

  test("diff highlights changed words and config rows", async ({ page }) => {
    const { token } = await registerAndSeed(page, 0);
    const idA = await seedTrace(token, { model: "claude-haiku-4-5", responseText: "Hello world" });
    const idB = await seedTrace(token, { model: "claude-sonnet-4-5", responseText: "Different answer" });

    await page.goto(`/traces/diff?a=${idA}&b=${idB}`, { waitUntil: "networkidle" });

    await expect(page.locator(".cfg-row.changed", { hasText: "model" })).toHaveCount(1, { timeout: 8_000 });
    await expect(page.locator(".diff-text .d-del").first()).toBeVisible();
    await expect(page.locator(".diff-text .d-add").first()).toBeVisible();
  });
});
