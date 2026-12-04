import { mkdirSync, readFileSync, readdirSync, unlinkSync, writeFileSync } from "node:fs";
import { expect, test, type Page, type Route } from "@playwright/test";
import { openOrganizationProfile, readAuthSeed, signInAsHost } from "../e2e/support/host";
import { sampleCustomer, emptyMockCustomer, MOCK_REFERENCE_TIME } from "../../src/lib/invoices/sample";
import { invoiceListItems } from "../../src/lib/invoices/page-model";
import type { InvoicePageState } from "../../src/app/invoice-page-actions";
import { warsawDate } from "../../src/lib/invoices/calendar";
import type { InvoiceDocument } from "../../src/lib/invoices/contract";
import { offlineClerkBilling } from "../e2e/support/invoice-network";
const seed = readAuthSeed();
const folder = ".screens/invoices-mock/v1";
test.beforeAll(({}, worker) => {
  // A soft layout failure restarts Playwright's worker before the next role.
  // Preserve the first role's captures when that happens.
  if (worker.workerIndex !== 0) return;
  mkdirSync(folder, { recursive: true });
  // Each bounded run replaces its own flat artifacts, so removed states or
  // shorter scroll sequences cannot leave a stale screenshot in the manifest.
  for (const file of readdirSync(folder, { withFileTypes: true })) if (file.isFile()
    && (/\.png$/.test(file.name) || ["layout-checks.json", "capture-manifest.json", "request-retry.json"].includes(file.name))) unlinkSync(`${folder}/${file.name}`);
});
function recordPicture(path: string, name: string, width: number, theme: string) {
  const file = `${folder}/capture-manifest.json`;
  let captures: { path: string; state: string; width: number; theme: string }[] = [];
  try { captures = JSON.parse(readFileSync(file, "utf8")).captures; } catch { /* first capture */ }
  captures.push({ path, state: name, width, theme });
  writeFileSync(file, JSON.stringify({ spec: "tests/visual/invoices.spec.ts", widths: [1440, 1280, 768, 390], themes: ["dark", "light"], reflowWidths: [320, 360], captures }, null, 2));
}
async function settleTheme(page: Page, theme: string) {
  await page.evaluate(async value => {
    document.documentElement.setAttribute("data-theme", value);
    // Flush the token change, then measure the settled surface rather than a
    // transient blend halfway through the kit's colour transitions.
    await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
    await Promise.race([
      Promise.all(document.getAnimations().filter(animation => animation.playState === "running" && animation.effect?.getComputedTiming().iterations !== Infinity).map(animation => animation.finished.catch(() => {}))),
      // Vendor animation promises can remain pending when a modal is resized.
      // Kit colour transitions finish within 250 ms; bound settling at 500 ms.
      new Promise<void>(resolve => setTimeout(resolve, 500)),
    ]);
  }, theme);
}
async function screenChecks(page: Page, name: string, width: number, theme: string) {
  const result = await page.evaluate(neighbor => {
    const root = document.querySelector("dialog[open]") ?? [...document.querySelectorAll(".cl-organizationProfile-root")].find(el => el.getBoundingClientRect().width > 0);
    if (!root) throw new Error("No profile or correction dialog to inspect");
    // Chromium retains layout boxes for a closed native details subtree.
    // checkVisibility also excludes that unpainted content from measurements.
    const visible = (el: Element) => el.checkVisibility({ contentVisibilityAuto: true, visibilityProperty: true }) && el.getBoundingClientRect().width > 0;
    const issues: string[] = [], baselineIssues: string[] = [], text: { rect: DOMRect; value: string }[] = [];
    const context = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!;
    const rgba = (color: string) => { context.clearRect(0, 0, 1, 1); context.fillStyle = color; context.fillRect(0, 0, 1, 1); return [...context.getImageData(0, 0, 1, 1).data].map((n, i) => i === 3 ? n / 255 : n); };
    const over = (top: number[], bottom: number[]) => [...top.slice(0, 3).map((n, i) => n * top[3] + bottom[i] * (1 - top[3])), 1];
    const luminance = (color: number[]) => color.slice(0, 3).map(n => n / 255).map(n => n <= .04045 ? n / 12.92 : ((n + .055) / 1.055) ** 2.4).reduce((sum, n, i) => sum + n * [.2126, .7152, .0722][i], 0);
    let minimumContrast = Infinity;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const node = walker.currentNode, parent = node.parentElement;
      if (!node.textContent?.trim() || !parent || !visible(parent) || parent.closest("svg, .visually-hidden")) continue;
      // Numerical inset/overlap checks cover our kit content. Compare the
      // surrounding vendor shell visually beside its existing pages too.
      if (!parent.closest(".panel, .stack, .profile-page, dialog[open]")) continue;
      if (!parent.closest(":disabled, [aria-disabled='true']")) {
        const ancestors: Element[] = []; for (let el: Element | null = parent; el; el = el.parentElement) ancestors.unshift(el);
        let background = [255, 255, 255, 1];
        for (const el of ancestors) background = over(rgba(getComputedStyle(el).backgroundColor), background);
        const style = getComputedStyle(parent), foreground = over(rgba(style.color), background);
        const a = luminance(foreground), b = luminance(background), contrast = (Math.max(a, b) + .05) / (Math.min(a, b) + .05);
        minimumContrast = Math.min(minimumContrast, contrast);
        const large = parseFloat(style.fontSize) >= 24 || parseFloat(style.fontSize) >= 18.66 && parseInt(style.fontWeight) >= 700;
        if (contrast < (large ? 3 : 4.5)) (neighbor ? baselineIssues : issues).push(`contrast ${contrast.toFixed(2)}: ${node.textContent.trim().slice(0, 60)}`);
      }
      const range = document.createRange(); range.selectNodeContents(node);
      for (const rect of range.getClientRects()) {
        if (!rect.width || !rect.height) continue;
        const block = parent.closest(".panel__head, .panel__pane, .table__row, .compare__col, .profile-page__title, .profile-section__head, .profile-section__body")
          ?? parent.closest("dialog[open]") ?? parent.closest(".stack");
        if (block) {
          const box = block.getBoundingClientRect(), style = getComputedStyle(block);
          if (rect.left < box.left + parseFloat(style.paddingLeft) - 1 || rect.right > box.right - parseFloat(style.paddingRight) + 1)
            issues.push(`inset: ${node.textContent.trim().slice(0, 80)}`);
        }
        text.push({ rect, value: node.textContent.trim().slice(0, 60) });
      }
    }
    const overlaps = (a: DOMRect, b: DOMRect) => Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1;
    for (let i = 0; i < text.length; i++) for (let j = i + 1; j < text.length; j++)
      if (overlaps(text[i].rect, text[j].rect)) issues.push(`text overlap: ${text[i].value} / ${text[j].value}`);
    for (const graphic of root.querySelectorAll(".panel svg, .stack svg, .panel img, .profile-page svg, .profile-page img, dialog[open] svg")) {
      if (!visible(graphic)) continue;
      for (const entry of text) if (overlaps(entry.rect, graphic.getBoundingClientRect())) issues.push(`text/graphic overlap: ${entry.value}`);
    }
    const controls = root.querySelectorAll(".stack button, .stack a, .panel input, .panel select, .profile-page button, .profile-page a, .profile-page input, .profile-page select, .filters__summary, dialog[open] button, dialog[open] a, .cl-navbarButton, .cl-modalCloseButton, .cl-navbarMobileMenuButton");
    let targets = 0;
    for (const control of controls) {
      if (!visible(control)) continue;
      const target = control.matches('input[type="radio"]') ? control.closest("label")! : control;
      const rect = target.getBoundingClientRect(); targets++;
      if (rect.width < 43.9 || rect.height < 43.9) (neighbor ? baselineIssues : issues).push(`target ${Math.round(rect.width)}×${Math.round(rect.height)}: ${(control.textContent?.trim() || control.getAttribute("aria-label") || control.tagName).slice(0, 80)}`);
    }
    if (document.documentElement.scrollWidth !== document.documentElement.clientWidth) issues.push("document horizontal overflow");
    return { issues: [...new Set(issues)], baselineIssues, textRects: text.length, targets, minimumContrast };
  }, name.startsWith("neighbor-"));
  mkdirSync(folder, { recursive: true });
  const path = `${folder}/layout-checks.json`;
  let ledger: unknown[] = []; try { ledger = JSON.parse(readFileSync(path, "utf8")); } catch { /* first capture */ }
  ledger.push({ name, width, theme, ...result }); writeFileSync(path, JSON.stringify(ledger, null, 2));
  // A product defect must fail this run without suppressing later states.
  // The builder reports it and leaves product source untouched.
  expect.soft(result.issues, `${name}, ${width}, ${theme}`).toEqual([]);
}
async function pictures(page: Page, name: string, prepare?: () => Promise<void>) {
  mkdirSync(folder, { recursive: true });
  const widths = [1440, 1280, 768, 390];
  for (const width of widths) for (const theme of ["dark", "light"]) {
    await page.setViewportSize({ width, height: 960 });
    // Resizing must not randomly hover a different PDF or control. Explicit
    // hover states opt in through prepare below and remain independently tested.
    await page.mouse.move(0, 0);
    await settleTheme(page, theme);
    await page.evaluate(() => {
      document.querySelectorAll("[data-invoice-capture-scroll]").forEach(el => el.removeAttribute("data-invoice-capture-scroll"));
      const root = document.querySelector("dialog[open]") ?? [...document.querySelectorAll(".cl-organizationProfile-root")].find(el => el.getBoundingClientRect().width > 0);
      if (!root) throw new Error("No capture root");
      const scroll = [root, ...root.querySelectorAll("*")].find(el => el.scrollHeight > el.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(el).overflowY)) ?? root.querySelector(".cl-pageScrollBox") ?? root;
      scroll.setAttribute("data-invoice-capture-scroll", "");
    });
    const scroll = page.locator("[data-invoice-capture-scroll]");
    if (await scroll.count()) await scroll.evaluate(el => { el.scrollTop = 0; });
    if (prepare) { await prepare(); await settleTheme(page, theme); }
    await screenChecks(page, name, width, theme);
    const first = `${folder}/${name}-${width}-${theme}.png`;
    await page.screenshot({ path: first, fullPage: true }); recordPicture(first, name, width, theme);
    if (await scroll.count()) {
      const metrics = await scroll.evaluate(el => ({ height: el.clientHeight, total: el.scrollHeight }));
      let previous = 0, part = 1;
      for (let offset = metrics.height * .85; offset < metrics.total; offset += metrics.height * .85) {
        const top = await scroll.evaluate((el, y) => { el.scrollTop = y; return el.scrollTop; }, offset);
        if (top <= previous || !metrics.height) break;
        previous = top;
        const path = `${folder}/${name}-${width}-${theme}-part-${++part}.png`;
        await page.screenshot({ path, fullPage: true }); recordPicture(path, name, width, theme);
      }
    }
  }
  for (const width of [320, 360]) for (const theme of ["dark", "light"]) {
    await page.setViewportSize({ width, height: 960 }); await page.mouse.move(0, 0); await settleTheme(page, theme);
    if (prepare) { await prepare(); await settleTheme(page, theme); }
    await screenChecks(page, `${name}-reflow`, width, theme);
  }
}
async function section(page: Page, label: string) {
  const profile = page.locator(".cl-organizationProfile-root");
  const drawer = profile.locator(".cl-navbarMobileMenuButton"); if (await drawer.isVisible()) await drawer.click();
  await profile.getByRole("button", { name: label, exact: true }).locator("visible=true").first().click();
}
// Presentation states use the real shipped components in Clerk's modal. Only
// Server Action answers are replaced. The authenticated journey separately
// exercises actual service writes and PDF bytes with verified sessions.
async function actionResult(route: Route, value: unknown) {
  await route.fulfill({ status: 200, contentType: "text/x-component", body: `0:${JSON.stringify({ a: "$@1", f: [], q: "", i: false, b: readFileSync(".next-invoices/BUILD_ID", "utf8").trim() })}\n1:${JSON.stringify(value)}\n` });
}
// Admins only (owner, 2026-11-18): a moderator has no Invoices entry, which
// tests/e2e/invoices.auth.spec.ts pins, so there is no moderator state to capture.
for (const [role, host] of [["admin", seed.hostA]] as const) test(`all invoice states: ${role}`, async ({ page }) => {
  test.setTimeout(600_000);
  expect(host.orgId, "Existing development role fixture required").toBeTruthy();
  const canManage = true, sample = sampleCustomer(), now = new Date(MOCK_REFERENCE_TIME);
  const project = (documents = sample.documents, billing = sample.billing): InvoicePageState => ({ items: invoiceListItems(documents, canManage, now, billing.details !== null), billing, canManage, sample: true, organization: host.orgId! });
  const unavailable = { code: "unavailable", error: "Invoices are unavailable right now. Try again in a few minutes." };
  const original = sample.documents.find(d => d.kind === "invoice" && d.status === "issued")!;
  const pendingCorrection: InvoiceDocument = { ...original, id: "doc_buyer_pending", kind: "correction", status: "pending", corrects: original.id, reason: "buyer",
    number: null, issue_date: null, payment_date: null, net: null, tax: null, gross: null, correctable_until: null, description: "Buyer details corrected" };
  const requested: InvoiceDocument = { ...sample.documents[0], id: "doc_requested", number: null, payment_date: null, payment_ref: null, issue_date: null,
    net: null, tax: null, gross: null, description: null, buyer: null, correctable_until: null };
  type Action = "load" | "billing" | "correction" | "invoice";
  let state = project();
  const replies: Partial<Record<Action, object>> = {};
  const ids: Record<"invoice" | "correction", string[]> = { invoice: [], correction: [] };
  const retryChecks: Record<string, boolean> = {};
  let hold: Action | undefined, release: (() => void) | undefined;
  await offlineClerkBilling(page);
  await signInAsHost(page, host.email);
  await page.waitForFunction(() => (window as unknown as { Clerk?: { loaded?: boolean } }).Clerk?.loaded === true);
  await page.route("**/rooms", async route => {
    if (!route.request().headers()["next-action"]) return route.continue();
    const input = route.request().postDataJSON()?.[0] as Record<string, unknown> | undefined;
    const action: Action = input && "details" in input ? "billing" : input && "request_id" in input ? "documentId" in input ? "correction" : "invoice" : "load";
    if (action === "correction" || action === "invoice") ids[action].push(String(input!.request_id));
    if (hold === action) { hold = undefined; await new Promise<void>(resolve => { release = resolve; }); }
    if (action !== "load" && !replies[action]) throw new Error(`Unstaged ${action} action: captures must never fall through to a write`);
    return actionResult(route, action === "load" ? state : replies[action]);
  });
  const profile = page.locator(".cl-organizationProfile-root");
  const dialog = () => page.getByRole("dialog", { name: /^Correct / });
  async function show(next: InvoicePageState, loading = false) {
    state = next;
    if (await profile.isVisible()) { await page.keyboard.press("Escape"); await expect(profile).toHaveCount(0); }
    await openOrganizationProfile(page, "Invoices");
    if (loading) await expect(profile.getByRole("status").filter({ hasText: "Loading" })).toHaveCount(2);
    else if (next.error) await expect(profile.getByRole("alert")).toContainText(next.error);
    else await expect(profile.getByText("Sample documents. Changes reset when the development server restarts.", { exact: true })).toBeVisible();
  }
  async function waitHeld() { await expect.poll(() => !!release).toBe(true); }
  function resume() { const done = release; release = undefined; if (!done) throw new Error("No action held"); done(); }
  async function openCorrect() { await profile.getByRole("button", { name: /^Correct / }).first().click(); await expect(dialog()).toBeVisible(); }
  async function closeCorrect() { await dialog().getByRole("button", { name: /^(Cancel|Close)$/ }).click(); await expect(dialog()).toHaveCount(0); }

  hold = "load"; await show(project(), true); await waitHeld();
  await pictures(page, `loading-${role}`); resume(); await expect(profile.getByRole("table")).toBeVisible();
  await pictures(page, `pending-invoice-${role}`);
  await pictures(page, `correction-pdf-hover-${role}`, async () => { await profile.locator(".table__row--correction").getByRole("link").first().hover(); });
  await show(unavailable); await pictures(page, `service-down-${role}`);
  state = project(); await profile.getByRole("button", { name: "Try again", exact: true }).click(); await expect(profile.getByRole("table")).toBeVisible();

  if (canManage) {
    // Both uses of InvoiceRequest get their own held/retry/success sequence.
    for (const [trigger, stem, document] of [["Missing an invoice?", "missing-invoice", requested], ["Issue now", "issue-now", sample.documents[0]]] as const) {
      await show(project()); replies.invoice = unavailable; hold = "invoice";
      await profile.getByRole("button", { name: trigger, exact: true }).click(); await waitHeld();
      await pictures(page, `${stem}-asking-admin`); resume();
      await expect(profile.getByRole("alert")).toContainText(unavailable.error); await pictures(page, `${stem}-unavailable-admin`);
      replies.invoice = { document }; state = project(document.id === requested.id ? [requested, ...sample.documents] : sample.documents);
      await profile.getByRole("button", { name: "Retry request", exact: true }).click();
      await expect(profile.getByRole("status").filter({ hasText: "Request sent" })).toBeVisible();
      retryChecks[stem] = ids.invoice.at(-1) === ids.invoice.at(-2); expect(retryChecks[stem]).toBe(true);
      await pictures(page, document.id === requested.id ? "requested-admin" : "issue-now-accepted-admin");
    }
    for (const [trigger, code, error] of [
      ["Issue now", "already_invoiced", "An invoice has already been issued for this payment. Reload the list."],
      ["Issue now", "request_open", "An invoice request is already open. Reload the list."],
      ["Missing an invoice?", "request_open", "An invoice request is already open. Reload the list."],
    ]) {
      await show(project()); replies.invoice = { code, error };
      await profile.getByRole("button", { name: trigger, exact: true }).click();
      await expect(profile.getByRole("button", { name: "Reload invoices", exact: true })).toBeVisible();
      await pictures(page, `${trigger === "Issue now" ? "issue-now" : "missing-invoice"}-${code}-admin`);
      await profile.getByRole("button", { name: "Reload invoices", exact: true }).click();
    }
  }

  await show(project());
  await profile.getByLabel("Search invoices", { exact: true }).click(); await pictures(page, `search-${role}`);
  state = project(sample.documents.filter(d => d.kind === "correction"));
  await profile.getByRole("combobox", { name: "Document kind", exact: true }).selectOption("correction");
  await profile.getByRole("button", { name: "Search", exact: true }).click();
  await expect(profile.getByRole("table").getByRole("row", { includeHidden: true })).toHaveCount(3); await pictures(page, `search-results-${role}`);
  await profile.getByLabel("Search invoices", { exact: true }).click();
  await profile.getByRole("textbox", { name: "Document number", exact: true }).fill("DOES-NOT-MATCH");
  state = project([]); await profile.getByRole("button", { name: "Search", exact: true }).click();
  await expect(profile.getByRole("heading", { name: "No documents match", exact: true })).toBeVisible(); await pictures(page, `search-empty-${role}`);
  state = project(); await profile.getByRole("button", { name: "Clear search", exact: true }).first().click(); await expect(profile.getByRole("table")).toBeVisible();
  await show(project([], emptyMockCustomer().billing));
  await expect(profile.getByText("Invoices appear here after each payment.", { exact: true })).toBeVisible(); await pictures(page, `empty-${role}`);
  if (canManage) {
    await profile.getByRole("button", { name: "Edit", exact: true }).click(); await pictures(page, "billing-first-save-form-admin");
    await profile.getByRole("button", { name: "Cancel", exact: true }).click();
  }
  await show(project(sample.documents, emptyMockCustomer().billing));
  await expect(profile.getByRole("button", { name: /^Correct / })).toHaveCount(0); await pictures(page, `no-billing-details-${role}`);
  for (const status of ["invalid", "unavailable", "not_applicable"] as const) {
    const details = status === "not_applicable" ? { ...sample.billing.details!, name: "Example Studio LLC", address_line1: "123 Example Street", postal_code: "10001", city: "New York", country: "US", tax_id: null }
      : { ...sample.billing.details!, tax_id: status === "invalid" ? "PL0000000000" : "PL9999999999" };
    await show(project(sample.documents, { ...sample.billing, details, vies: { status, checked_at: status === "not_applicable" ? null : MOCK_REFERENCE_TIME } }));
    await pictures(page, `billing-vies-${status}-${role}`);
  }
  const lastDay = { ...original, correctable_until: warsawDate(now) };
  await show(project([lastDay])); await expect(profile.getByRole("button", { name: /^Correct / })).toHaveCount(1);
  await pictures(page, `last-inclusive-day-${role}`);
  if (canManage) {
    await openCorrect(); await pictures(page, "last-inclusive-day-dialog-admin"); await closeCorrect();
    await show(project()); await profile.getByRole("button", { name: "Edit", exact: true }).click();
    await pictures(page, "billing-edit-company-admin");
    await profile.getByRole("radio", { name: "Individual", exact: true }).check(); await pictures(page, "billing-edit-individual-admin");
    await profile.getByRole("radio", { name: "Company", exact: true }).check();
    replies.billing = { code: "invalid_fields", error: "Check the highlighted fields.", fields: { name: "Enter this field.", country: "Choose a valid country.", tax_id: "Check the VAT ID and its country prefix." } };
    await profile.getByRole("button", { name: "Save details", exact: true }).click();
    for (const message of Object.values((replies.billing as { fields: Record<string, string> }).fields)) await expect(profile.getByText(message, { exact: true })).toBeVisible();
    await pictures(page, "billing-invalid-fields-admin");
    // Editing a field clears prior errors, as in the actual form.
    await profile.getByRole("textbox", { name: "Company name", exact: true }).fill("Example Studio updated");
    replies.billing = { code: "version_conflict", error: "These details changed meanwhile. Reload the billing details before saving." };
    await profile.getByRole("button", { name: "Save details", exact: true }).click();
    await expect(profile.getByRole("button", { name: "Save details", exact: true })).toBeDisabled();
    await expect(profile.getByRole("button", { name: "Reload billing details", exact: true })).toBeVisible(); await pictures(page, "billing-version-conflict-admin");
    await profile.getByRole("button", { name: "Reload billing details", exact: true }).click();
    await expect(profile.getByRole("button", { name: "Edit", exact: true })).toBeVisible();
    await profile.getByRole("button", { name: "Edit", exact: true }).click();
    const savedBilling = { ...sample.billing, version: "fixture-v2", details: { ...sample.billing.details!, name: "Example Studio updated" } };
    await profile.getByRole("textbox", { name: "Company name", exact: true }).fill(savedBilling.details.name);
    replies.billing = unavailable; hold = "billing";
    await profile.getByRole("button", { name: "Save details", exact: true }).click(); await waitHeld();
    await pictures(page, "billing-saving-admin"); resume();
    await expect(profile.getByRole("alert")).toContainText(unavailable.error); await pictures(page, "billing-unavailable-admin");
    replies.billing = { saved: true, billing: savedBilling }; state = project(sample.documents, savedBilling);
    await profile.getByRole("button", { name: "Save details", exact: true }).click();
    await expect(profile.getByRole("status").filter({ hasText: "Billing details saved" })).toBeVisible(); await pictures(page, "billing-saved-admin");

    await show(project()); await openCorrect(); await pictures(page, "correct-ready-admin");
    replies.correction = unavailable; hold = "correction";
    await dialog().getByRole("button", { name: "Ask for correction", exact: true }).click(); await waitHeld();
    await expect(dialog().getByRole("button", { name: "Cancel", exact: true })).toBeDisabled();
    await page.keyboard.press("Escape"); await expect(dialog()).toBeVisible();
    await pictures(page, "correct-asking-admin"); resume();
    await expect(dialog().getByRole("alert")).toContainText(unavailable.error); await pictures(page, "correct-unavailable-admin");
    replies.correction = { document: pendingCorrection }; state = project([pendingCorrection, ...sample.documents]);
    await dialog().getByRole("button", { name: "Retry correction", exact: true }).click();
    const success = page.getByRole("dialog", { name: "Correction requested", exact: true });
    await expect(success.getByRole("status")).toContainText("Correction requested");
    retryChecks.correction = ids.correction.at(-1) === ids.correction.at(-2); expect(retryChecks.correction).toBe(true);
    await pictures(page, "correct-requested-admin"); await success.getByRole("button", { name: "Done", exact: true }).click();
    await expect(profile.getByRole("button", { name: `Correct ${original.number}`, exact: true })).toHaveCount(0); await pictures(page, "pending-correction-admin");
    for (const [code, error] of [
      ["not_correctable", "This document cannot be corrected. Reload the list."],
      ["correction_pending", "A correction is already being issued. Reload the list."],
      ["nothing_to_correct", "There are no saved buyer changes to apply. Reload the billing details."],
    ]) {
      await show(project()); await openCorrect(); replies.correction = { code, error };
      await dialog().getByRole("button", { name: "Ask for correction", exact: true }).click();
      await expect(dialog().getByRole("alert")).toContainText(error);
      await expect(dialog().getByRole("button", { name: "Ask for correction", exact: true })).toHaveCount(0);
      await pictures(page, `correct-${code}-admin`); await closeCorrect();
    }
    const printedName = "PrintedBuyer".repeat(20).slice(0, 200), savedName = "CurrentBuyer".repeat(20).slice(0, 200);
    await show(project([{ ...original, buyer: { ...original.buyer!, name: printedName } }], { ...sample.billing, details: { ...sample.billing.details!, name: savedName } }));
    await openCorrect(); await expect(dialog().getByText(printedName, { exact: true })).toBeVisible(); await expect(dialog().getByText(savedName, { exact: true })).toBeVisible();
    await pictures(page, "correct-long-buyer-admin"); await closeCorrect();
    // Contract 1.2.0: a correction may change a printed VAT ID or country; the one stop left is a
    // saved VAT ID the check calls invalid, which the corrected invoice would leave off.
    await show(project([{ ...original, buyer: { ...original.buyer!, tax_id: "PL5250001009" } }], { ...sample.billing, details: { ...sample.billing.details!, tax_id: "DE123456789" } }));
    await openCorrect(); await expect(dialog().getByRole("button", { name: "Ask for correction", exact: true })).toBeVisible();
    await pictures(page, "correct-vat-id-change-admin"); await closeCorrect();
    await show(project([original], { ...sample.billing, details: { ...sample.billing.details!, country: "PL", tax_id: "PL0000000000" }, vies: { status: "invalid", checked_at: sample.billing.vies!.checked_at } }));
    await openCorrect(); await expect(dialog()).toContainText("was not confirmed, so the corrected invoice would be issued without it");
    await expect(dialog().getByRole("button", { name: "Ask for correction", exact: true })).toHaveCount(0);
    await pictures(page, "correct-invalid-vat-id-admin"); await closeCorrect();
    writeFileSync(`${folder}/request-retry.json`, JSON.stringify({ fixtureOnly: true, ...retryChecks }, null, 2));
    await page.unroute("**/rooms");
    await section(page, "Organization logo"); await pictures(page, "neighbor-logo-admin");
    await section(page, "API tokens"); await pictures(page, "neighbor-tokens-admin");
  }
  await page.keyboard.press("Escape"); await expect(profile).toHaveCount(0);
});
