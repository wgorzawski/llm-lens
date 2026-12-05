import { test, expect } from "@playwright/test";
import type { Page } from "@playwright/test";
import { register, waitForApi } from "./helpers";

async function createKey(page: Page, name: string) {
  await page.getByRole("button", { name: /Create new key/ }).click();
  await page.getByPlaceholder("server-prod").fill(name);
  await Promise.all([
    waitForApi(page, "POST", "/keys"),
    page.getByRole("button", { name: "Generate key" }).click(),
  ]);
}

async function closeCreateModal(page: Page) {
  await page.getByRole("button", { name: "Done" }).click();
  await expect(page.locator(".modal")).toHaveCount(0);
}

test.describe("API keys page (/keys)", () => {
  test("navigates to /keys when API keys is clicked in sidebar", async ({ page }) => {
    await register(page);

    await page.locator(".sb-item", { hasText: "API keys" }).click();
    await page.waitForURL("**/keys", { timeout: 8_000 });
    await page.waitForLoadState("networkidle");

    await expect(page.locator(".ak-title")).toBeVisible({ timeout: 5_000 });
    await expect(page.locator(".ak-title")).toHaveText("API keys");
    expect(page.url()).toContain("/keys");
  });

  test("creates an API key and shows reveal banner", async ({ page }) => {
    await register(page);
    await page.goto("/keys", { waitUntil: "networkidle" });

    await createKey(page, "production");

    await expect(page.getByText("This is the only time you'll see the full token")).toBeVisible({ timeout: 5_000 });
    const keyText = await page.locator(".created-token code").textContent();
    expect(keyText).toBeTruthy();
    expect(keyText!.length).toBeGreaterThan(10);
  });

  test("created key appears in the list", async ({ page }) => {
    await register(page);
    await page.goto("/keys", { waitUntil: "networkidle" });

    await createKey(page, "staging");
    await closeCreateModal(page);

    await expect(page.locator(".ak-row")).toHaveCount(1, { timeout: 5_000 });
    await expect(page.locator(".ak-row").getByText("staging", { exact: true })).toBeVisible();
  });

  test("revokes an API key", async ({ page }) => {
    await register(page);
    await page.goto("/keys", { waitUntil: "networkidle" });

    await createKey(page, "to-revoke");
    await closeCreateModal(page);
    await expect(page.locator(".ak-row")).toHaveCount(1, { timeout: 5_000 });

    page.once("dialog", (d) => void d.accept());
    await page.locator("button[title='More']").first().click();
    await page.locator(".ctx-item", { hasText: "Revoke key" }).click();
    await expect(page.locator(".ak-row")).toHaveCount(0, { timeout: 5_000 });
    await expect(page.getByText("No matching keys")).toBeVisible({ timeout: 5_000 });
  });

  test("can create multiple keys", async ({ page }) => {
    await register(page);
    await page.goto("/keys", { waitUntil: "networkidle" });

    for (const name of ["key-one", "key-two"]) {
      await createKey(page, name);
      await closeCreateModal(page);
    }

    await expect(page.locator(".ak-row")).toHaveCount(2, { timeout: 5_000 });
  });

  test("key is persisted after navigating away and back", async ({ page }) => {
    await register(page);
    await page.goto("/keys", { waitUntil: "networkidle" });

    await createKey(page, "persistent");
    await closeCreateModal(page);

    // Navigate to home and back
    await page.locator(".sb-item", { hasText: "Traces" }).click();
    await page.waitForURL("**/", { timeout: 5_000 });
    await page.waitForLoadState("networkidle");

    await page.locator(".sb-item", { hasText: "API keys" }).click();
    await page.waitForURL("**/keys", { timeout: 5_000 });
    await page.waitForLoadState("networkidle");

    await expect(page.locator(".ak-row")).toHaveCount(1, { timeout: 5_000 });
  });
});
