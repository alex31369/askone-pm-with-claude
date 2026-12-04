import { expect, test, type Page } from "@playwright/test";
import { openOrganizationProfile, readAuthSeed, signInAsHost } from "../e2e/support/host";
import { BASE_URL } from "../e2e/support/server";
import { expectPricingReady } from "../e2e/support/pricing";
import { setupClerkTestingToken } from "@clerk/testing/playwright";
import { expectClerkAccentContrast, recordClerkAmber, visitClerkSettings } from "./support/clerk-amber";

async function expectReadingFace(page: Page) {
  await page.evaluate(() => document.fonts.ready);
  await expect.poll(() => page.locator(".cl-organizationProfile-root .cl-navbarButton, .cl-pricingTableCard")
    .evaluateAll(elements => {
      const visible = elements.filter(element => element.getBoundingClientRect().width > 0);
      if (!visible.length) return ["Clerk text surface missing"];
      return visible.map(element => getComputedStyle(element).fontFamily)
        .filter(family => !family.toLowerCase().includes("figtree"));
    }), { message: "Clerk's loaded text surfaces use the reading face in either palette" }).toEqual([]);
}

// Real development Clerk, current app CSS, no appearance mocks. Two jobs: the
// inventory is evidence for choosing appearance keys, and the contrast check is
// the assertion — Clerk takes `colorPrimary` into text on its navigation, tabs
// and section actions, where the amber fill is 1.8:1 on the light panel, so
// every element wearing a `clerk-accent` hook must clear 4.5:1 on whatever
// Clerk actually painted behind it. No invitation, payment method or plan
// change is submitted.
test("Clerk's accented organization surfaces stay readable in both palettes", async ({ page, context }, info) => {
  // A partial retry must not look complete because old state files survived.
  const run = new Date().toISOString().replace(/[:.]/g, "-");
  await signInAsHost(page, readAuthSeed().hostA.email);
  for (const palette of ["light", "dark"] as const) {
    await context.addCookies([{ name: "askone-theme", value: palette, url: BASE_URL }]);
    await page.goto("/rooms");
    await expect(page.locator("html")).toHaveAttribute("data-theme", palette);
    await openOrganizationProfile(page);
    await visitClerkSettings(page, async state => {
      await expectReadingFace(page);
      await recordClerkAmber(page, info, `${run}-${palette}-${state}`);
      await expectClerkAccentContrast(page, `${palette}/${state}`);
    });
    await page.locator(".cl-modalCloseButton").click();
    await expect(page.locator(".cl-organizationProfile-root")).toHaveCount(0);
  }
});

/* The test above measures the surfaces this repo *repaints*. This one measures
 * the public pricing surfaces, where the claim is the opposite one: the accent
 * reaches no text at all, so there is nothing here to hold to a floor.
 *
 * It is written as an absence because the first version of it asserted a
 * presence that does not exist. It required an enabled `button` inside every
 * `.cl-pricingTableCard` and held it to 4.5:1 — on a *signed-out* table, which
 * is the one state these two pages are ever rendered in. Measured twice on
 * `2026-09-18` with `@clerk/nextjs` 7.8.2: both cards reach
 * `data-component-status="ready"` carrying prices and **zero buttons**. The
 * card's only control is a `switch` labelled "Billed annually", and the accent
 * reaches it as a *fill* under `--amber-ink` — the pairing
 * `tests/unit/theme-contrast.test.ts` already certifies, and the pairing
 * `design/kit.css` deliberately leaves out of the `clerk-accent` set because a
 * filled control already passes. So retargeting the poll at the switch would
 * have repeated the original mistake in a new costume rather than fixed it.
 *
 * What makes the absence assertable rather than vacuous: `clerk-accent` is
 * hooked onto exactly three element keys in `src/lib/clerk-appearance.ts` —
 * `navbarButton`, `tabButton`, `profileSectionPrimaryButton` — all of them
 * organization-profile chrome that a pricing table never renders. Measured on
 * the same day, the inventory returns **zero** accent-as-ink elements on both
 * paths in both palettes. The day Clerk starts painting a plan name or a
 * period label with `colorPrimary`, this goes red and sends a person to look,
 * which is the moment a fourth `clerk-accent` rule would be needed.
 *
 * Nothing here can pass against an empty page: `expectPricingReady` requires
 * two cards with a price on the paid one, and `recordClerkAmber` requires a
 * loaded Clerk root before it will write an inventory. */
test("Clerk takes our accent into no text on the public pricing surfaces", async ({ page, context }, info) => {
  const run = new Date().toISOString().replace(/[:.]/g, "-");
  await setupClerkTestingToken({ page });
  for (const palette of ["light", "dark"] as const) {
    await context.addCookies([{ name: "askone-theme", value: palette, url: BASE_URL }]);
    await page.emulateMedia({ colorScheme: palette });
    for (const [path, surface] of [["/", "landing"], ["/pricing", "pricing"]]) {
      await page.goto(path);
      await expect(page.locator("html")).toHaveAttribute("data-theme", palette);
      await expectPricingReady(page);
      await expectReadingFace(page);
      const inventory = await recordClerkAmber(page, info, `${run}-${palette}-${surface}-plans`);
      expect(inventory.matches.filter(match => match.visible).map(match => ({ keys: match.keys, text: match.text })),
        `${palette}/${surface}: Clerk painted text with our accent here — it needs a kit.css rule and a floor`,
      ).toEqual([]);
    }
  }
});
