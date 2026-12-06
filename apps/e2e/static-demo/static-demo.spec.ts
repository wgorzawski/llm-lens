import { test, expect, type Page } from "@playwright/test";

// One walk through the static demo: everything is answered by the in-browser backend,
// so a fresh browser context always starts from the build-time demo data.

const rows = (page: Page) => page.locator(".list-row:not(.head)");

test("static demo: sign in and use every main page", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (err) => errors.push(err.message));
  page.on("dialog", (dialog) => void dialog.accept());

  await test.step("sign in with the prefilled demo account", async () => {
    await page.goto("login");
    await expect(page.locator('input[type="email"]')).toHaveValue("demo@llmlens.dev");
    await page.locator('button[type="submit"]').click();
    await page.waitForURL((url) => !url.pathname.endsWith("/login"));
    await expect(page.getByText("data lives in your browser")).toBeVisible();
  });

  await test.step("list and filter traces", async () => {
    await page.locator("button", { hasText: "List" }).first().click();
    await expect(rows(page).first()).toBeVisible();
    const all = await rows(page).count();
    await page.locator('input[placeholder*="Search" i]').fill("charged");
    await expect.poll(() => rows(page).count()).toBeLessThan(all);
    await expect(rows(page).first()).toBeVisible();
    await page.locator('input[placeholder*="Search" i]').fill("");
    await expect.poll(() => rows(page).count()).toBe(all);
  });

  await test.step("open a trace, star it and add a note", async () => {
    await rows(page).first().click();
    await page.waitForURL(/\/traces\/[^/]+$/);
    const star = page.locator('button[title="Star"], button[title="Unstar"]').first();
    const before = await star.getAttribute("title");
    await star.click();
    await expect(page.locator('button[title="Star"], button[title="Unstar"]').first()).not.toHaveAttribute("title", before ?? "");
    await page.locator(".insp-tab", { hasText: "Notes" }).click();
    await page.locator("textarea").first().fill("Checked in the static demo");
    await page.locator("button.primary", { hasText: "Post" }).click();
    await expect(page.getByText("Checked in the static demo")).toBeVisible();
  });

  await test.step("replay gives a labelled simulated response", async () => {
    const original = page.url();
    await page.locator("button", { hasText: "Replay" }).first().click();
    await page.waitForURL((url) => url.href !== original);
    await expect(page.getByText("[Simulated replay]").first()).toBeVisible();
  });

  await test.step("compare two traces", async () => {
    await page.goto("./");
    await page.locator("button", { hasText: "List" }).first().click();
    const boxes = page.locator(".list-row:not(.head) .cbox");
    await boxes.nth(0).click();
    await boxes.nth(1).click();
    await page.locator("button.primary", { hasText: "Compare diff" }).click();
    await page.waitForURL(/\/traces\/diff/);
    await expect(page.locator(".runtag, .cfg-row").first()).toBeVisible();
  });

  await test.step("dashboard", async () => {
    await page.goto("dashboards");
    await expect(page.getByText("Spend by model")).toBeVisible();
  });

  await test.step("create an API key", async () => {
    await page.goto("keys");
    await page.locator("button", { hasText: "Create new key" }).click();
    await page.locator('input[placeholder="server-prod"]').fill("smoke-key");
    await page.locator(".modal button.primary", { hasText: "Generate key" }).click();
    await expect(page.locator(".modal-title", { hasText: "Key created" })).toBeVisible();
    await page.locator(".modal button.primary", { hasText: "Done" }).click();
    await expect(page.locator(".ak-row", { hasText: "smoke-key" })).toBeVisible();
  });

  await test.step("settings: save the profile", async () => {
    await page.goto("settings");
    await page.locator('input[type="text"]').first().fill("Smoke Tester");
    await page.locator("button", { hasText: "Save changes" }).first().click();
    await expect(page.getByText("Profile saved")).toBeVisible();
  });

  await test.step("changes survive a reload, Reset brings the demo data back", async () => {
    await page.goto("keys");
    await expect(page.locator(".ak-row", { hasText: "smoke-key" })).toBeVisible();
    await page.locator(".sdb-reset").click();
    await page.waitForURL(/\/login$/);
    await page.locator('button[type="submit"]').click();
    await page.waitForURL((url) => !url.pathname.endsWith("/login"));
    await page.goto("keys");
    await expect(page.locator(".ak-row", { hasText: "production" }).first()).toBeVisible();
    await expect(page.locator(".ak-row", { hasText: "smoke-key" })).toHaveCount(0);
  });

  expect(errors).toEqual([]);
});

test("a deep link opens the requested page", async ({ page }) => {
  await page.goto("login");
  await page.locator('button[type="submit"]').click();
  await page.waitForURL((url) => !url.pathname.endsWith("/login"));
  await page.goto("settings");
  await expect(page).toHaveURL(/\/settings$/);
  await expect(page.locator(".set-nav-item", { hasText: "Profile" })).toBeVisible();
});
