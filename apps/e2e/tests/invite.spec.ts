import { test, expect } from "@playwright/test";
import type { Browser, Page } from "@playwright/test";
import { register, makeEmail, waitForApi, gotoApp, waitForHydration, DEFAULT_PASSWORD } from "./helpers";

async function openMembers(page: Page) {
  await gotoApp(page, "/settings");
  await page.locator(".set-nav-item", { hasText: "Members" }).click();
  await expect(page.locator(".set-section-title", { hasText: "Members" })).toBeVisible();
}

// Owner invites a fresh user, the invitee registers and accepts the invite link.
async function inviteAndAccept(browser: Browser) {
  const ownerCtx = await browser.newContext();
  const inviteeCtx = await browser.newContext();
  const ownerPage = await ownerCtx.newPage();
  const inviteePage = await inviteeCtx.newPage();

  await register(ownerPage);
  await openMembers(ownerPage);

  const inviteeEmail = makeEmail();
  await ownerPage.locator('input[placeholder="teammate@company.com"]').fill(inviteeEmail);
  await Promise.all([
    waitForApi(ownerPage, "POST", "/members/invite"),
    ownerPage.locator("button", { hasText: "+ Invite" }).click(),
  ]);

  const inviteUrl = await ownerPage.locator("input[readonly]").inputValue();
  expect(inviteUrl).toContain("/invite/");

  await register(inviteePage, inviteeEmail);
  await gotoApp(inviteePage, new URL(inviteUrl).pathname);
  await Promise.all([
    waitForApi(inviteePage, "POST", "/accept"),
    inviteePage.getByRole("button", { name: "Accept invite" }).click(),
  ]);
  await inviteePage.waitForURL((url) => !url.pathname.includes("invite"));
  await expect(inviteePage.getByText(/You joined/)).toBeVisible();

  return { ownerPage, inviteeEmail, close: async () => { await ownerCtx.close(); await inviteeCtx.close(); } };
}

test.describe("Invite flow", () => {
  test("invited user can accept invite", async ({ browser }) => {
    const { ownerPage, close } = await inviteAndAccept(browser);
    try {
      await expect(ownerPage).toHaveURL(/\/settings/);
    } finally {
      await close();
    }
  });

  // App bug: apps/web/app/pages/settings.vue calls useOrgMembers() and awaits
  // fetchMembers(), but useOrgMembers() creates a fresh non-shared ref per call
  // (composables/useOrgMembers.ts), so SettingsMembers.vue never sees the
  // fetched members after a page load and lists none.
  test("accepted invitee appears in members list", async ({ browser }) => {
    const { ownerPage, inviteeEmail, close } = await inviteAndAccept(browser);
    try {
      await openMembers(ownerPage);
      await ownerPage.reload();
    await waitForHydration(ownerPage);
      await openMembers(ownerPage);
      await expect(ownerPage.locator(".member-row .member-email", { hasText: inviteeEmail })).toBeVisible();
    } finally {
      await close();
    }
  });

  test("invite token page shows 404 for unknown token", async ({ page }) => {
    // guests are redirected to /login by the auth middleware, so sign in first
    await register(page);
    await gotoApp(page, "/invite/invalid-token-xyz");
    await expect(page.locator("body")).toContainText(/not found|invalid|expired|error/i);
  });

  // A signed-out visitor must be able to open the invite link itself: the page
  // has a "Sign in / Create account" branch, and signing up from it returns to
  // the invite (?redirect=) so the token is not lost.
  test("signed-out invitee opens the invite and accepts after creating an account", async ({ browser }) => {
    const ownerCtx = await browser.newContext();
    const inviteeCtx = await browser.newContext(); // never gets a session cookie up front
    const ownerPage = await ownerCtx.newPage();
    const inviteePage = await inviteeCtx.newPage();

    await register(ownerPage);
    await openMembers(ownerPage);
    const inviteeEmail = makeEmail();
    await ownerPage.locator('input[placeholder="teammate@company.com"]').fill(inviteeEmail);
    await Promise.all([
      waitForApi(ownerPage, "POST", "/members/invite"),
      ownerPage.locator("button", { hasText: "+ Invite" }).click(),
    ]);
    const inviteUrl = await ownerPage.locator("input[readonly]").inputValue();
    expect(inviteUrl).toContain("/invite/");
    const token = new URL(inviteUrl).pathname.split("/").pop();

    // Signed out: the invite preview renders (no redirect to /login), with the
    // sign-in branch offered for the invited email.
    await gotoApp(inviteePage, `/invite/${token}`);
    await expect(inviteePage.getByText(/Sign in or create an account/)).toBeVisible();

    // "Create account" carries the invite URL along; after the account exists
    // the browser is back on the invite page, now with an Accept button.
    await inviteePage.getByRole("link", { name: "Create account" }).click();
    await inviteePage.waitForURL(/\/register\?redirect=/, { timeout: 5_000 });
    await inviteePage.locator('input[type="email"]').fill(inviteeEmail);
    await inviteePage.locator('input[type="password"]').fill(DEFAULT_PASSWORD);
    await inviteePage.locator('button[type="submit"]').click();
    await inviteePage.waitForURL(/\/invite\//, { timeout: 10_000 });
    await expect(inviteePage.getByRole("button", { name: "Accept invite" })).toBeVisible({ timeout: 5_000 });

    await Promise.all([
      waitForApi(inviteePage, "POST", "/accept"),
      inviteePage.getByRole("button", { name: "Accept invite" }).click(),
    ]);
    await inviteePage.waitForURL((url) => !url.pathname.includes("invite"));
    await expect(inviteePage.getByText(/You joined/)).toBeVisible();

    await ownerCtx.close();
    await inviteeCtx.close();
  });
});
