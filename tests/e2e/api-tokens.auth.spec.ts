import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { openOrganizationProfile, readAuthSeed, signInAsHost } from "./support/host";
import { remove, select } from "./support/seeded";

// Real settings actions, Clerk session, HTTP routes and development Postgres.
// No mail transport, vendor mock or bypass of the token-management controls.
const seed = readAuthSeed();
// This spec puts a real, valid token on screen; a failure's retained trace
// would keep it, readable, in test-results (`test-harness`, v1.6.0; screenshots
// and video are already off in this config).
test.use({ trace: "off" });
test("mint, copy, use, revoke and refuse an API token from Clerk's organization profile", async ({ page, context, playwright }) => {
  const name = `FAQ browser ${randomUUID()}`;
  const anonymous = await playwright.request.newContext();
  try {
    await signInAsHost(page, seed.hostA.email);
    await openOrganizationProfile(page, "API tokens");
    await page.setViewportSize({ width: 390, height: 844 });
    for (const theme of ["dark", "light"]) {
      await page.evaluate(value => document.documentElement.setAttribute("data-theme", value), theme);
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
    }
    await expect(page.getByRole("button", { name: "Create token", exact: true })).toBeDisabled();
    await page.getByRole("textbox", { name: "Token name", exact: true }).fill(name);
    await expect(page.getByRole("button", { name: "Create token", exact: true })).toBeEnabled();
    await page.getByRole("button", { name: "Create token", exact: true }).click();
    const secret = page.getByRole("textbox", { name: "New API token", exact: true });
    const secretDialog = page.getByRole("dialog", { name: "New API token", exact: true });
    await expect(secretDialog).toBeVisible();
    await expect(secret).toBeVisible();
    const token = await secret.inputValue();
    expect(token).toMatch(/^ask_[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]{43}$/);
    // Every dialog has a close button in its head (design review `2026-11-06`).
    // On a secret shown once, the first press before copying warns and keeps it.
    await secretDialog.getByRole("button", { name: "Close dialog", exact: true }).click();
    await expect(secretDialog.getByRole("alert")).toContainText("Closing loses it for good");
    await expect(secretDialog).toBeVisible();
    await expect(secret).toHaveValue(token);
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await page.getByRole("button", { name: "Copy token", exact: true }).click();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(token);
    // 2026-09-20: the server shows this token once, and closing the dialog drops
    // it — so a reflex must not close it. Assert the capability rather than one
    // gesture: every dismissal route a person can reach leaves the secret on
    // screen, and only the dialog's own Done takes it away. Escape and the
    // backdrop are the two the platform offers on a modal <dialog>.
    await page.keyboard.press("Escape");
    await expect(secretDialog).toBeVisible();
    await expect(secret).toHaveValue(token);
    await page.mouse.click(4, 4);
    await expect(secretDialog).toBeVisible();
    await expect(secret).toHaveValue(token);
    const endpoint = new URL("/api/v1/rooms", page.url()).href;
    const headers = { Authorization: `Bearer ${token}` };
    // The APIRequestContext has no Clerk or visitor cookies.
    expect((await anonymous.get(endpoint, { headers })).status()).toBe(200);
    expect((await anonymous.get(endpoint)).status()).toBe(401);
    await secretDialog.getByRole("button", { name: "Done", exact: true }).click();
    await expect(secret).toHaveCount(0);
    await expect(page.getByRole("textbox", { name: "Token name", exact: true })).toHaveValue("");
    await page.reload();
    await openOrganizationProfile(page, "API tokens");
    await expect(secret).toHaveCount(0);
    await expect(page.getByText(name, { exact: true })).toBeVisible();
    await page.locator(".panel").filter({ has: page.getByText(name, { exact: true }) }).last()
      .getByRole("button", { name: "Revoke", exact: true }).click();
    const confirmation = page.getByRole("dialog", { name: "Revoke API token", exact: true });
    await expect(confirmation).toBeVisible();
    // Merely opening the decision must not revoke anything.
    expect((await anonymous.get(endpoint, { headers })).status()).toBe(200);
    // An Escape pressed at our dialog is ours and stops there. `showModal()`
    // puts us in the top layer but the DOM tree does not move, so before
    // `2026-09-20` the same key also reached Clerk's handler and took its whole
    // modal down behind a *cancelled* decision — back on /rooms, organization
    // profile gone, for pressing Escape to say no. Both halves are the claim:
    // our dialog closes, and the surface it is nested in is still standing.
    await page.keyboard.press("Escape");
    await expect(confirmation).toHaveCount(0);
    await expect(page.locator(".cl-organizationProfile-root")).toBeVisible();
    expect((await anonymous.get(endpoint, { headers })).status()).toBe(200);
    await page.locator(".panel").filter({ has: page.getByText(name, { exact: true }) }).last()
      .getByRole("button", { name: "Revoke", exact: true }).click();
    await expect(confirmation).toBeVisible();
    await confirmation.getByRole("button", { name: "Revoke token", exact: true }).click();
    await expect(page.getByText("Token revoked.", { exact: true })).toBeVisible();
    expect((await anonymous.get(endpoint, { headers })).status()).toBe(401);
    await expect(page.getByText(name, { exact: true })).toHaveCount(0);
  } finally {
    await anonymous.dispose();
    const [workspace] = await select("workspaces", `clerk_org_id=eq.${seed.hostA.orgId}&select=id`);
    if (workspace) await remove("api_tokens", `workspace_id=eq.${workspace.id}&name=eq.${encodeURIComponent(name)}`);
  }
});

test("a moderator has no token custom page and retired settings redirects", async ({ page }) => {
  await signInAsHost(page, seed.moderator.email);
  await openOrganizationProfile(page);
  await expect(page.locator(".cl-organizationProfile-root").getByRole("button", { name: "API tokens", exact: true })).toHaveCount(0);
  const retired = await page.request.get("/rooms/settings", { maxRedirects: 0 });
  expect(retired.status()).toBe(308);
  expect(new URL(retired.headers().location, page.url()).pathname).toBe("/rooms");
});

test("the closed console copies a cookie-free Answered link", async ({ page, context, browser }) => {
  await signInAsHost(page, seed.hostA.email);
  await page.goto(`/rooms/${seed.otherRoomCode}`);
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.getByRole("button", { name: "Export", exact: true }).click();
  await page.getByRole("button", { name: "Copy answers link", exact: true }).click();
  const url = await page.evaluate(() => navigator.clipboard.readText());
  expect(url).toBe(new URL(`/r/${seed.otherRoomCode}?view=answered`, page.url()).href);
  const visitor = await browser.newContext();
  try {
    const publicPage = await visitor.newPage();
    expect((await publicPage.goto(url))?.status()).toBe(200);
    await expect(publicPage.getByRole("link", { name: /^Answered/ })).toHaveAttribute("aria-current", "page");
    expect((await visitor.cookies()).some(cookie => cookie.name === "askone_visitor")).toBe(false);
  } finally { await visitor.close(); }
});
