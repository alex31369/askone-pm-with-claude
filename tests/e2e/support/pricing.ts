import { expect, type Page } from "@playwright/test";
import { FREE, PREMIUM } from "../../../src/lib/plan";

/** Real server copy and real Clerk cards. No amount is pinned: Clerk owns
 * prices; plan.ts owns capacity. Also used by the camera so an empty client
 * mount cannot be filed as a completed pricing capture. */
export async function expectPlanSummary(page: Page) {
  const summary = page.locator("#pricing [data-plan-summary]");
  await expect(summary).toBeVisible();
  await expect(summary).toContainText(`${FREE.openRoomLimit} open room`);
  await expect(summary).toContainText(`${FREE.participantCap.toLocaleString("en-US")} participants per room`);
  await expect(summary).toContainText(`${PREMIUM.openRoomLimit} open rooms`);
  await expect(summary).toContainText(`${PREMIUM.participantCap.toLocaleString("en-US")} participants per room`);
  // The capacity is renewed per room because there is no monthly pool at all;
  // the concurrent room cap remains explicit so this does not promise an
  // unlimited total. This helper runs on both `/` and `/pricing`.
  await expect(summary).toContainText(/participant limits apply separately to each room/i);
  await expect(summary).toContainText(/no monthly participant pool or monthly reset/i);
  await expect(summary).toContainText(/open-room limits .* still apply/i);
  await expect(summary).toContainText(/Free includes[^.]*surveys/);
  await expect(summary).toContainText(/Free includes[^.]*moderators/);
  await expect(summary).not.toContainText(/\p{Sc}/u);
}

/** What Clerk rendered, not what the page does with it. Whether a reader has a
 * next step after the price is each page's own claim and is asserted in each
 * page's own spec — `/` and `/pricing` answer it differently and both are
 * right. */
export async function expectPricingReady(page: Page) {
  await expectPlanSummary(page);
  const table = page.locator("#pricing .cl-pricingTable-root");
  await expect(table).toBeVisible();
  const cards = table.locator(".cl-pricingTableCard");
  await expect(cards).toHaveCount(2, { timeout: 30_000 });
  for (const plan of [FREE, PREMIUM]) {
    const card = cards.filter({ has: page.getByText(plan.planName, { exact: true }) });
    await expect(card).toBeVisible();
    // Accept any paid amount from Clerk without copying a charge. Free may
    // be spelled out instead of quoted as a currency amount.
    if (plan === PREMIUM) await expect(card).toContainText(/(?:\p{Sc}\s*\d|\d[\d.,\s]*\p{Sc})/u);
  }
}

export async function expectPricingGeometry(page: Page) {
  await expect.poll(() => page.evaluate(() => {
    const cards = [...document.querySelectorAll("#pricing .cl-pricingTableCard")]
      .map(element => element.getBoundingClientRect());
    const summary = document.querySelector("#pricing [data-plan-summary]")?.getBoundingClientRect();
    const width = document.documentElement.clientWidth;
    const failures: string[] = [];
    if (cards.length !== 2 || !summary) return ["Pricing has not rendered"];
    if (document.documentElement.scrollWidth > width) failures.push("Page scrolls sideways");
    for (const card of cards) {
      if (card.width <= 0 || card.left < 0 || card.right > width + 1) failures.push("Card exceeds viewport");
      if (card.top < summary.bottom) failures.push("Card overlaps summary");
    }
    if (width <= 390 && (Math.abs(cards[0].left - cards[1].left) > 1 || cards[1].top < cards[0].bottom)) {
      failures.push("Phone cards do not stack");
    }
    return failures;
  }), { message: "Loaded pricing fits the viewport below its server summary" }).toEqual([]);
}
