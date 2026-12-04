import { expect, test, type Page } from "@playwright/test";
import { openOrganizationProfile, readAuthSeed, signInAsHost } from "./support/host";
import { offlineClerkBilling } from "./support/invoice-network";
import { sampleCustomer } from "../../src/lib/invoices/sample";

// Real verified Clerk sessions and the real Server Actions/PDF route; the
// invoice service is the offline mock. No invoice tables or provider calls.
const seed = readAuthSeed();
const signedOut = new WeakMap<Page, string[]>();
test.beforeEach(async ({ page }) => {
  signedOut.set(page, []);
  page.on("response", response => {
    // Invoice actions run on /rooms. Clerk deliberately makes its own action
    // on /sign-in before any session exists (session-token-and-uat-missing).
    if (new URL(response.url()).pathname === "/rooms" && response.request().headers()["next-action"] && response.headers()["x-clerk-auth-status"] === "signed-out") signedOut.get(page)!.push("Server Action refused a signed-out session");
  });
  // This journey never opens Billing. Refuse accidental commerce requests too.
  await offlineClerkBilling(page);
});
test.afterEach(async ({ page }) => { expect(signedOut.get(page)).toEqual([]); });

async function blockInvoiceLoads(page: Page, shouldBlock: (query: Record<string, unknown>) => boolean) {
  await page.route("**/rooms", route => {
    const request = route.request(), input = request.headers()["next-action"] ? request.postDataJSON()?.[0] : undefined;
    if (input && typeof input === "object" && !("details" in input) && !("request_id" in input) && shouldBlock(input)) return route.abort();
    return route.continue();
  });
}

test("admin lists, downloads, saves details and asks for a pending buyer correction", async ({ page }) => {
  await signInAsHost(page, seed.hostA.email);
  await page.waitForFunction(() => (window as unknown as { Clerk?: { loaded?: boolean } }).Clerk?.loaded === true);
  await openOrganizationProfile(page, "Invoices");
  const profile = page.locator(".cl-organizationProfile-root");
  await expect(profile.getByRole("table", { name: "Invoice documents" })).toBeVisible();
  await expect(profile.getByText(/^Refund · Corrects /)).toBeVisible();
  await expect(profile.getByText(/^Buyer details corrected · Corrects /)).toBeVisible();
  const link = profile.getByRole("link", { name: /^Download ASK\// }).first();
  const response = await page.request.get((await link.getAttribute("href"))!);
  expect(response.status()).toBe(200); expect(response.headers()["cache-control"]).toBe("no-store");
  expect(response.headers()["x-content-type-options"]).toBe("nosniff");
  expect((await response.body()).subarray(0, 5).toString()).toBe("%PDF-");
  expect(await link.getAttribute("href")).not.toContain("scope=");
  await profile.getByLabel("Search invoices", { exact: true }).click();
  await profile.getByRole("textbox", { name: "Document number", exact: true }).fill("NO-SUCH-DOCUMENT");
  await profile.getByRole("button", { name: "Search", exact: true }).click();
  await expect(profile.getByRole("heading", { name: "No documents match", exact: true })).toBeVisible();
  await profile.getByRole("button", { name: "Clear search", exact: true }).first().click();
  await expect(profile.getByRole("table", { name: "Invoice documents" })).toBeVisible();
  await profile.getByRole("button", { name: "Issue now", exact: true }).click();
  await expect(profile.getByText("Request sent. The invoice is listed as pending and gets its number and PDF once issued.", { exact: true })).toBeVisible();
  await profile.getByRole("button", { name: "Missing an invoice?", exact: true }).click();
  await expect(profile.getByText("Invoice requested", { exact: true })).toBeVisible();
  await profile.getByRole("button", { name: "Edit", exact: true }).click();
  await expect(profile.getByText("Save or cancel your billing details to ask for a correction.", { exact: true })).toBeVisible();
  await expect(profile.getByRole("button", { name: /^Correct ASK\// })).toHaveCount(0);
  await profile.getByRole("textbox", { name: "Company name", exact: true }).fill("Example Studio — browser correction");
  await profile.getByRole("button", { name: "Save details", exact: true }).click();
  await expect(profile.getByRole("status").filter({ hasText: "Billing details saved" })).toBeVisible();
  const correct = profile.getByRole("button", { name: /^Correct ASK\// }).first();
  await correct.click();
  const dialog = page.getByRole("dialog", { name: /^Correct ASK\// });
  await expect(dialog.getByText("Buyer as printed", { exact: true })).toBeVisible();
  await expect(dialog.getByText("Current billing details", { exact: true })).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Cancel", exact: true })).toBeFocused();
  await page.keyboard.press("Escape"); await expect(dialog).toHaveCount(0); await expect(profile).toBeVisible();
  await correct.click();
  await dialog.getByRole("button", { name: "Ask for correction", exact: true }).click();
  const success = page.getByRole("dialog", { name: "Correction requested", exact: true });
  await expect(success.getByRole("status")).toContainText("It's listed as pending and gets its number and PDF once issued.");
  await expect(success.getByText("Refresh invoices to check its progress.", { exact: true })).toBeVisible();
  await success.getByRole("button", { name: "Done", exact: true }).click();
  const pending = profile.getByRole("row").filter({ has: page.getByText("Being issued", { exact: true }) }).filter({ hasText: "Buyer details corrected" });
  await expect(pending).toHaveCount(1); await expect(pending.getByRole("link")).toHaveCount(0);
  await profile.getByRole("button", { name: "Refresh invoices", exact: true }).click();
  await expect(pending).toHaveCount(1);
  await page.keyboard.press("Escape"); await expect(profile).toHaveCount(0);
});
test("Try again reruns the search that failed", async ({ page }) => {
  await signInAsHost(page, seed.hostA.email);
  await page.waitForFunction(() => (window as unknown as { Clerk?: { loaded?: boolean } }).Clerk?.loaded === true);
  await openOrganizationProfile(page, "Invoices");
  const profile = page.locator(".cl-organizationProfile-root");
  const table = profile.getByRole("table", { name: "Invoice documents" });
  await expect(table).toBeVisible();
  const query = "NO-INVOICE-FOR-RETRY";
  await blockInvoiceLoads(page, filters => filters.number === query);
  await profile.getByLabel("Search invoices", { exact: true }).click();
  const number = profile.getByRole("textbox", { name: "Document number", exact: true });
  await number.fill(query);
  await profile.getByRole("button", { name: "Search", exact: true }).click();
  const retry = profile.getByRole("button", { name: "Try again", exact: true });
  await expect(retry).toBeVisible();
  await expect(table).toBeVisible();
  await expect(number).toHaveValue(query);
  await page.unroute("**/rooms");
  await retry.click();
  await expect(profile.getByRole("heading", { name: "No documents match", exact: true })).toBeVisible();
  await expect(retry).toHaveCount(0);
});
// 2026-11-17: the editor sent the parent's current version with the draft it
// started from, so a refresh while editing silently overwrote another admin's
// save. The draft and its version are taken together.
test("a refresh keeps the draft's version and a failed billing Reload keeps the draft until Try again succeeds", async ({ page }) => {
  await signInAsHost(page, seed.hostA.email);
  await page.waitForFunction(() => (window as unknown as { Clerk?: { loaded?: boolean } }).Clerk?.loaded === true);
  await openOrganizationProfile(page, "Invoices");
  const profile = page.locator(".cl-organizationProfile-root");
  await profile.getByRole("button", { name: "Edit", exact: true }).click();
  const other = await page.context().newPage();
  await offlineClerkBilling(other);
  await other.goto("/rooms");
  await other.waitForFunction(() => (window as unknown as { Clerk?: { loaded?: boolean } }).Clerk?.loaded === true);
  await openOrganizationProfile(other, "Invoices");
  const otherProfile = other.locator(".cl-organizationProfile-root");
  await otherProfile.getByRole("button", { name: "Edit", exact: true }).click();
  await otherProfile.getByRole("textbox", { name: "City", exact: true }).fill("Kraków second admin");
  await otherProfile.getByRole("button", { name: "Save details", exact: true }).click();
  await expect(otherProfile.getByRole("status").filter({ hasText: "Billing details saved" })).toBeVisible();
  await other.close();
  await profile.getByRole("button", { name: "Refresh invoices", exact: true }).click();
  await expect(profile.getByRole("button", { name: "Refresh invoices", exact: true })).toBeEnabled();
  const name = profile.getByRole("textbox", { name: "Company name", exact: true });
  await name.fill("Example Studio — stale editor");
  await profile.getByRole("button", { name: "Save details", exact: true }).click();
  await expect(profile.getByRole("alert").filter({ hasText: "These details changed meanwhile." })).toBeVisible();
  await expect(profile.getByRole("status").filter({ hasText: "Billing details saved" })).toHaveCount(0);
  await blockInvoiceLoads(page, () => true);
  await profile.getByRole("button", { name: "Reload billing details", exact: true }).click();
  const retry = profile.getByRole("button", { name: "Try again", exact: true });
  await expect(retry).toBeEnabled();
  await expect(name).toHaveValue("Example Studio — stale editor");
  await page.unroute("**/rooms");
  await retry.click();
  await expect(name).toHaveCount(0);
  await expect(profile.getByText(/Kraków second admin/)).toBeVisible();
  await expect(retry).toHaveCount(0);
});
// 2026-11-17: a refresh that failed replaced the whole page with its error and
// unmounted the billing editor, so Try again brought back saved details and
// the admin's typing was gone. An outage now keeps the page it already shows.
test("a refresh that cannot reach the server keeps the billing editor and its draft", async ({ page }) => {
  await signInAsHost(page, seed.hostA.email);
  await page.waitForFunction(() => (window as unknown as { Clerk?: { loaded?: boolean } }).Clerk?.loaded === true);
  await openOrganizationProfile(page, "Invoices");
  const profile = page.locator(".cl-organizationProfile-root");
  await profile.getByRole("button", { name: "Edit", exact: true }).click();
  const name = profile.getByRole("textbox", { name: "Company name", exact: true });
  await name.fill("Example Studio — typed, not saved");
  // Only the page load action: it is the one whose argument is a filters object.
  let refused = 0;
  await blockInvoiceLoads(page, () => { refused++; return true; });
  await profile.getByRole("button", { name: "Refresh invoices", exact: true }).click();
  await expect(profile.getByRole("alert").first()).toBeVisible();
  expect(refused).toBeGreaterThan(0);
  await expect(name).toHaveValue("Example Studio — typed, not saved");
  await expect(profile.getByRole("table", { name: "Invoice documents" })).toBeVisible();
  await page.unroute("**/rooms");
  await profile.getByRole("button", { name: "Try again", exact: true }).click();
  await expect(profile.getByRole("button", { name: "Try again", exact: true })).toHaveCount(0);
  await expect(name).toHaveValue("Example Studio — typed, not saved");
});
// Billing is admins only (owner, 2026-11-18: "only admins can see and read
// billing"). A moderator of the same organization, whose admin gets 200 for
// this sample document, has no Invoices entry and gets one 404 for its PDF.
test("moderator has no Invoices entry and the PDF route refuses it", async ({ page }) => {
  test.skip(!seed.moderator.orgId, "Development instance has no moderator fixture.");
  await signInAsHost(page, seed.moderator.email);
  await page.waitForFunction(() => (window as unknown as { Clerk?: { loaded?: boolean } }).Clerk?.loaded === true);
  await openOrganizationProfile(page);
  const profile = page.locator(".cl-organizationProfile-root");
  await expect(profile.getByRole("button", { name: "Members", exact: true }).locator("visible=true").first()).toBeVisible();
  await expect(profile.getByRole("button", { name: "Invoices", exact: true })).toHaveCount(0);
  const issued = sampleCustomer().documents.find(d => d.kind === "invoice" && d.status === "issued")!;
  const refused = await page.request.get(`/invoices/${encodeURIComponent(issued.id)}/pdf`);
  expect(refused.status()).toBe(404); expect(refused.headers()["cache-control"]).toBe("no-store");
  await page.keyboard.press("Escape"); await expect(profile).toHaveCount(0);
});
