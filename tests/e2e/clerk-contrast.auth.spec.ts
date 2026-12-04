import { writeFileSync } from "node:fs";
import { setupClerkTestingToken } from "@clerk/testing/playwright";
import { expect, test, type Page } from "@playwright/test";
import { readContrast, type Probe, type Reading } from "./support/clerk-contrast";
import { openOrganizationProfile, readAuthSeed, signInAsHost } from "./support/host";
import { BASE_URL } from "./support/server";

/* Clerk's own screens hold the kit's floors in both palettes, measured on the
   rendered DOM (`2026-11-21`). Before this, Clerk derived every edge from
   `colorBorder` at 7-11 %: on the phone in dark mode the email field's edge
   read 1.10:1, "Continue with Google" 1.07:1 and the section dividers were
   gone, and in light mode Clerk's links were amber on white at 1.51:1. The
   rules are in `design/kit.css` (§ Clerk's edges); this spec is their test.

   Everything is read, then judged at once, so one run names every element
   under its floor rather than the first. Nothing here writes app data: forms
   are opened and left, and the sign-in code is asked for a `+clerk_test`
   address, which Clerk never mails. Signing in as the seeded host leaves one
   development session, as every authenticated spec's sign-in does, which
   Clerk expires on its own. */

const seed = readAuthSeed();
const themes = ["light", "dark"] as const;
const widths = [390, 1440];
type Row = Reading & { screen: string; theme: string; width: number };

const fields = (root: string): Probe[] => [
  { label: "field edge", selector: `${root} .cl-formFieldInput`, kind: "edge" },
];
const SIGN_IN: Probe[] = [
  ...fields(".cl-signIn-root"),
  { label: "social button edge", selector: ".cl-socialButtonsBlockButton", kind: "edge" },
  { label: "social button label", selector: ".cl-socialButtonsBlockButtonText", kind: "text" },
  { label: "or divider", selector: ".cl-dividerLine", kind: "divider" },
  { label: "footer link", selector: ".cl-footerActionLink", kind: "text" },
];
const SIGN_UP: Probe[] = [
  ...fields(".cl-signUp-root"),
  { label: "consent checkbox edge", selector: ".cl-formFieldCheckboxInput", kind: "edge" },
  { label: "show password icon", selector: ".cl-formFieldInputShowPasswordIcon", kind: "icon" },
  { label: "legal links", selector: ".cl-signUp-root label a", kind: "text" },
  { label: "social button edge", selector: ".cl-socialButtonsBlockButton", kind: "edge" },
  { label: "or divider", selector: ".cl-dividerLine", kind: "divider" },
  { label: "footer link", selector: ".cl-footerActionLink", kind: "text" },
];
const CODE: Probe[] = [
  { label: "code field edge", selector: ".cl-otpCodeFieldInput", kind: "edge" },
  { label: "edit address icon", selector: ".cl-identityPreviewEditButton", kind: "icon" },
];
// "Resend" is disabled for its first 30 seconds, and a disabled control has
// no floor (SC 1.4.3); it is read once it can be pressed.
const RESEND: Probe[] = [
  { label: "resend link", selector: ".cl-formResendCodeLink:not(:disabled), .cl-formResendCodeLink:not(:disabled) *", kind: "text" },
];
const CHECKED: Probe[] = [
  { label: "consent checkbox edge, checked", selector: ".cl-formFieldCheckboxInput:checked", kind: "edge" },
  { label: "consent tick", selector: ".cl-formFieldCheckboxInput:checked", kind: "icon", pseudo: "::before" },
];
// Focus is read on the focused element alone, so a resting neighbour cannot
// stand in for the ring, and only what focus adds is read, so the resting
// edge cannot either. The code field's boxes never hold focus: the box the
// next digit goes into carries `data-focus-within`.
const focused = (label: string, selector = ":focus"): Probe[] => [{ label: `${label}, focused`, selector, kind: "focus" }];

// From the email field, Shift+Tab lands on the last sign-in button above the
// "or" line: Google, the only one configured.
async function focusSocialButton(page: Page) {
  await page.locator('input[name="identifier"]').focus();
  await page.keyboard.press("Shift+Tab");
  await expect(page.locator(".cl-socialButtonsBlockButton").last()).toBeFocused();
}
const POPOVER: Probe[] = [
  { label: "menu items", selector: ".cl-userButtonPopoverActionButton, .cl-userButtonPopoverActionButton *", kind: "text" },
  { label: "menu dividers", selector: ".cl-userButtonPopoverActions, .cl-userButtonPopoverActionButton__signOut", kind: "divider", side: "top" },
];
const USER_PROFILE: Probe[] = [
  { label: "section dividers", selector: ".cl-userProfile-root .cl-profileSection", kind: "divider", side: "top" },
  { label: "badges", selector: ".cl-userProfile-root .cl-badge, .cl-userProfile-root .cl-badge *", kind: "text" },
  { label: "section actions", selector: ".cl-userProfile-root :is(.cl-profileSectionPrimaryButton, .cl-menuButton), .cl-userProfile-root :is(.cl-profileSectionPrimaryButton, .cl-menuButton) *", kind: "text" },
];
const DRAWER: Probe[] = [
  { label: "menu drawer edge", selector: ".cl-userProfile-root .cl-navbar", kind: "edge", side: "right", againstOwnFill: true },
  { label: "menu drawer items", selector: ".cl-userProfile-root .cl-navbarButton, .cl-userProfile-root .cl-navbarButton *", kind: "text" },
];
const SWITCHER: Probe[] = [
  { label: "menu items", selector: ".cl-organizationSwitcherPopoverActionButton, .cl-organizationSwitcherPopoverActionButton *", kind: "text" },
  { label: "menu dividers", selector: ".cl-organizationSwitcherPopoverActions, .cl-organizationSwitcherPopoverActionButton", kind: "divider", side: "top" },
];
const MEMBERS: Probe[] = [
  { label: "tab divider", selector: ".cl-organizationProfile-root .cl-tabListContainer", kind: "divider", side: "bottom" },
  { label: "row dividers", selector: ".cl-organizationProfile-root :is(.cl-tableRow, .cl-tableBodyCell)", kind: "divider", side: "top" },
  { label: "search field edge", selector: ".cl-organizationProfile-root .cl-organizationProfileMembersSearchInput", kind: "edge" },
  { label: "role select edge", selector: ".cl-organizationProfile-root .cl-selectButton", kind: "edge" },
  { label: "badges", selector: ".cl-organizationProfile-root :is(.cl-badge, .cl-notificationBadge), .cl-organizationProfile-root :is(.cl-badge, .cl-notificationBadge) *", kind: "text" },
  { label: "table headers", selector: ".cl-organizationProfile-root .cl-tableHeaderCell", kind: "text" },
  { label: "tabs", selector: ".cl-organizationProfile-root .cl-tabButton, .cl-organizationProfile-root .cl-tabButton *", kind: "text" },
];
const INVOICES: Probe[] = [
  { label: "outlined buttons", selector: ".cl-organizationProfile-root .btn--ghost", kind: "edge" },
  { label: "search field edge", selector: ".cl-organizationProfile-root .field__input", kind: "edge" },
];

async function clerkLoaded(page: Page) {
  await page.waitForFunction(() => (window as unknown as { Clerk?: { loaded?: boolean } }).Clerk?.loaded === true);
}

test("Clerk's fields, outlined buttons, dividers, badges and links meet the kit's floors", async ({ page, browser }, testInfo) => {
  test.setTimeout(900_000);
  const rows: Row[] = [];
  const read = async (target: Page, screen: string, probes: Probe[], theme: string, width: number) => {
    for (const reading of await readContrast(target, probes)) rows.push({ ...reading, screen, theme, width });
  };

  // Signed out, in contexts of their own so the host's session renders none of it.
  for (const theme of themes) for (const width of widths) {
    const context = await browser.newContext({ baseURL: BASE_URL, viewport: { width, height: 900 }, colorScheme: theme });
    await context.addCookies([{ name: "askone-theme", value: theme, url: BASE_URL }]);
    const out = await context.newPage();
    await setupClerkTestingToken({ page: out });
    await out.goto("/sign-in");
    const identifier = out.locator('input[name="identifier"]');
    await identifier.waitFor();
    await read(out, "sign-in", SIGN_IN, theme, width);
    await identifier.focus();
    await read(out, "sign-in", focused("field edge"), theme, width);
    await out.locator(".cl-socialButtonsBlockButton").first().hover();
    await read(out, "sign-in, button hovered", [SIGN_IN[1]], theme, width);
    await out.mouse.move(0, 0);
    await focusSocialButton(out);
    await read(out, "sign-in", focused("social button"), theme, width);
    await identifier.fill(seed.hostA.email);
    const sent = out.waitForResponse(response => response.url().includes("prepare_first_factor"));
    await out.getByRole("button", { name: "Continue", exact: true }).click();
    await sent;
    const code = out.locator(".cl-otpCodeFieldInput").first();
    await code.waitFor();
    await out.mouse.move(0, 0);
    await read(out, "sign-in code", CODE, theme, width);
    await code.focus();
    await read(out, "sign-in code", focused("code field edge", '.cl-otpCodeFieldInput[data-focus-within="true"]'), theme, width);
    await out.locator(".cl-formResendCodeLink:not(:disabled)").waitFor({ timeout: 45_000 });
    await read(out, "sign-in code", RESEND, theme, width);
    // "Use another method" opens the list of factors, under a Back link.
    await out.locator(".cl-footerActionLink").first().click();
    await out.locator(".cl-backLink").waitFor();
    await out.mouse.move(0, 0);
    await read(out, "sign-in methods", [{ label: "back link", selector: ".cl-backLink, .cl-backLink *", kind: "text" }], theme, width);
    await out.goto("/sign-up");
    const password = out.locator(".cl-signUp-root .cl-formFieldInput[name=password]");
    await password.waitFor();
    await read(out, "sign-up", SIGN_UP, theme, width);
    await password.focus();
    await read(out, "sign-up", focused("password field edge"), theme, width);
    const consent = out.locator(".cl-formFieldCheckboxInput");
    await consent.check();
    await consent.blur();
    await out.mouse.move(0, 0);
    await read(out, "sign-up", CHECKED, theme, width);
    await context.close();
  }

  // Forced colours drop every box-shadow, so focus there is the outline
  // `kit.css` adds in its forced-colours block.
  {
    const context = await browser.newContext({ baseURL: BASE_URL, viewport: { width: 1440, height: 900 }, forcedColors: "active" });
    const out = await context.newPage();
    await setupClerkTestingToken({ page: out });
    await out.goto("/sign-in");
    const identifier = out.locator('input[name="identifier"]');
    await identifier.waitFor();
    await identifier.focus();
    await read(out, "sign-in", focused("field edge"), "forced colours", 1440);
    await focusSocialButton(out);
    await read(out, "sign-in", focused("social button"), "forced colours", 1440);
    await context.close();
  }

  await signInAsHost(page, seed.hostA.email);
  for (const theme of themes) for (const width of widths) {
    await page.context().addCookies([{ name: "askone-theme", value: theme, url: BASE_URL }]);
    await page.emulateMedia({ colorScheme: theme });
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/rooms");
    await clerkLoaded(page);
    await page.locator(".cl-userButtonTrigger").click();
    await page.locator(".cl-userButtonPopoverCard").waitFor();
    await read(page, "user menu", POPOVER, theme, width);
    await page.locator(".cl-userButtonPopoverActionButton__manageAccount").click();
    const user = page.locator(".cl-userProfile-root");
    await user.locator(".cl-badge").first().waitFor();
    await page.mouse.move(0, 0);
    await read(page, "user profile", USER_PROFILE, theme, width);
    await user.locator(".cl-profileSectionPrimaryButton__profile").click();
    const first = user.locator(".cl-formFieldInput").first();
    await first.waitFor();
    await page.mouse.move(0, 0);
    await read(page, "user profile form", fields(".cl-userProfile-root"), theme, width);
    await first.focus();
    await read(page, "user profile form", focused("field edge"), theme, width);
    const drawer = user.locator(".cl-navbarMobileMenuButton");
    if (width < 769) {
      await drawer.click();
      await user.locator(".cl-navbar").locator("visible=true").first().waitFor();
      await page.mouse.move(width - 1, 899);
      await read(page, "user profile menu", DRAWER, theme, width);
    }

    await page.goto("/rooms");
    await clerkLoaded(page);
    await page.locator(".cl-organizationSwitcherTrigger").click();
    await page.locator(".cl-organizationSwitcherPopoverActionButton__manageOrganization").waitFor();
    await read(page, "organization menu", SWITCHER, theme, width);
    await page.keyboard.press("Escape");
    await openOrganizationProfile(page, "Members");
    const organization = page.locator(".cl-organizationProfile-root");
    // The rows render as placeholders first; the role picker is the real row.
    await organization.locator(".cl-selectButton__role").first().waitFor();
    await read(page, "members", MEMBERS, theme, width);
    await organization.locator(".cl-organizationProfileMembersSearchInput").focus();
    await read(page, "members", focused("search field edge"), theme, width);

    await page.goto("/rooms");
    await clerkLoaded(page);
    await openOrganizationProfile(page, "Invoices");
    await organization.getByRole("table", { name: "Invoice documents" }).waitFor();
    await organization.getByLabel("Search invoices", { exact: true }).click();
    await organization.getByRole("textbox", { name: "Document number", exact: true }).waitFor();
    await read(page, "invoices", INVOICES, theme, width);
  }

  const report = rows.map(r => `${r.ratio < r.floor ? "BELOW" : "ok   "} ${r.theme.padEnd(14)} ${String(r.width).padStart(4)} ${r.screen} · ${r.label}: ${r.ratio} (floor ${r.floor}, ${r.matches} read, weakest ${r.weakest})`).join("\n");
  writeFileSync(testInfo.outputPath("clerk-contrast.txt"), report);
  await testInfo.attach("clerk-contrast", { body: report, contentType: "text/plain" });
  expect(rows.filter(r => r.ratio < r.floor).map(r => `${r.theme} ${r.width} ${r.screen} · ${r.label}: ${r.ratio} < ${r.floor}`)).toEqual([]);
});
