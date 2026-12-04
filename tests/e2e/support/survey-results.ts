import { expect, type Page } from "@playwright/test";
import { expectTextContrast } from "./contrast";

/** Real layout and accessibility, shared by behavior tests and the camera.
 * Call only in states that must have results; an absent card must fail. */
export async function expectSurveyResults(page: Page) {
  const results = page.locator(".survey__result");
  await expect(results.first()).toBeVisible();
  await expect.poll(() => page.evaluate(() => {
    const failures: string[] = [];
    const cards = [...document.querySelectorAll<HTMLElement>(".survey")]
      .filter(card => card.querySelector(".survey__result"));
    if (!cards.length) return ["results missing"];
    for (const card of cards) {
      const large = card.classList.contains("survey--large");
      const phone = innerWidth <= 720 && !large;
      const denominator = card.querySelector(".survey__summary")?.textContent?.match(/^\d+/)?.[0];
      if (denominator === undefined) { failures.push("answered denominator missing"); continue; }
      const respondents = Number(denominator);
      const largeSize = innerWidth <= 720 ? 17 : 30;
      const summary = card.querySelector<HTMLElement>(".survey__summary")!;
      if (large && parseFloat(getComputedStyle(summary).fontSize) !== largeSize) failures.push("projector summary lost its phone/wall scale");
      const rows = [...card.querySelectorAll<HTMLElement>(".survey__result")];
      let firstBar: DOMRect | undefined, firstCount: DOMRect | undefined;
      for (const row of rows) {
        const bar = row.querySelector<HTMLElement>(".survey__bar");
        const fill = row.querySelector<HTMLElement>(".meter__fill");
        const count = row.querySelector<HTMLElement>(".survey__count");
        const votes = row.querySelector<HTMLElement>(".survey__votes");
        if (!bar || !fill || !count || !votes) { failures.push("result incomplete"); continue; }
        const b = bar.getBoundingClientRect(), c = count.getBoundingClientRect(), r = row.getBoundingClientRect();
        firstBar ??= b; firstCount ??= c;
        if (bar.contains(count) || b.right >= c.left || c.right > r.right + 1) failures.push("count is not outside the track");
        if (b.width <= 0 || Math.abs(b.height - (large ? 16 : 9)) > 0.1) failures.push("track lost its slim result scale");
        if (Math.abs(b.left - firstBar.left) > 1 || Math.abs(b.right - firstBar.right) > 1
          || Math.abs(c.width - firstCount.width) > 1) failures.push("result columns do not align");
        const countStyle = getComputedStyle(count);
        // next/font can compile the family to a hashed alias. Compare with the
        // resolved kit token, not the font's friendly source name.
        const normalizeFamily = (value: string) => value.replace(/["'\s]/g, "").toLowerCase();
        if (countStyle.textAlign !== "right" || normalizeFamily(countStyle.fontFamily) !== normalizeFamily(countStyle.getPropertyValue("--font-body"))
          || !countStyle.fontVariantNumeric.includes("tabular-nums")) failures.push("numeric column lost its type or alignment");
        if (countStyle.backgroundColor !== "rgba(0, 0, 0, 0)") failures.push("count still paints a chip");
        if (large && parseFloat(countStyle.fontSize) !== largeSize) failures.push("projector result lost its phone/wall scale");
        if ((getComputedStyle(votes).display === "none") !== phone) failures.push("vote visibility disagrees with the viewport/surface");
        const percentage = count.textContent?.match(/([<>]?\d+%)$/)?.[1];
        const voteCount = votes.textContent?.match(/^\d+/)?.[0];
        if (!percentage || !voteCount) { failures.push("result numbers missing"); continue; }
        const ratio = respondents ? Number(voteCount) / respondents : 0;
        const expectedPercentage = ratio > 0 && ratio < 0.01 ? "<1%"
          : ratio > 0.99 && ratio < 1 ? ">99%" : `${Math.round(ratio * 100)}%`;
        if (percentage !== expectedPercentage) failures.push("percentage falsely rounds an interior result to an endpoint");
        const displayed = phone ? percentage : `${voteCount} · ${percentage}`;
        if (count.innerText !== displayed) failures.push("visible result text wraps or shows the wrong numbers");
        const range = document.createRange(); range.selectNodeContents(count);
        if ([...range.getClientRects()].some(rect => rect.width > 0 && (rect.left < c.left - 1 || rect.right > c.right + 1))) failures.push("result text escapes its fixed column");
        if (count.scrollWidth > count.clientWidth + 1) failures.push("result text overflows its column");
        const fillWidth = fill.getBoundingClientRect().width;
        if (Math.abs(fillWidth - b.width * ratio) > 0.05) failures.push("fill no longer represents its actual share of votes");
        // A narrow track can quantize a genuine subpixel fill to zero in the
        // browser's layout precision. Keep the authored percentage interior;
        // the pixel tolerance above checks rendering without exaggerating tiny
        // shares through a minimum fill width. The bounded label stays truthful.
        const authoredPercent = parseFloat(fill.style.width);
        if (ratio > 0 && ratio < 1 && !(authoredPercent > 0 && authoredPercent < 100)) failures.push("a partial result was authored as empty or full");
      }
    }
    if (document.documentElement.scrollWidth !== document.documentElement.clientWidth) failures.push("horizontal page overflow");
    return failures;
  }), { message: "results have aligned slim tracks, external numbers and the correct phone/wall display" }).toEqual([]);
  await expectTextContrast(page.locator(".survey__count"));
  for (const row of await results.all()) {
    const numbers = (await row.locator(".survey__count").textContent())!.match(/^(\d+) · ([<>]?\d+%)$/)!;
    const percentage = numbers[2] === "<1%" ? "less than 1%" : numbers[2] === ">99%" ? "more than 99%" : numbers[2];
    const label = `${numbers[1]} ${numbers[1] === "1" ? "vote" : "votes"}, ${percentage}`;
    await expect(row).toHaveRole("img");
    await expect(row).toHaveAccessibleName(label);
    expect((await row.ariaSnapshot()).split(label).length - 1, "both numbers are announced exactly once, including on phones").toBe(1);
  }
}

/** A rating's distribution on a phone or the console reads across one row
 * (owner, `2026-11-07`, design review call 3): a column per score, its share
 * above and its score below. Real layout, read in one pass: every column in
 * one row, inside its card, no share label overlapping its neighbour, each
 * fill as tall as its share, and one accessible name per column. */
export async function expectScaleResults(page: Page, respondents: number) {
  const steps = page.locator(".survey__step[role=img]");
  await expect(steps.first()).toBeVisible();
  await expect.poll(() => page.evaluate(respondents => {
    const failures: string[] = [];
    const scales = [...document.querySelectorAll<HTMLElement>(".survey__scale")];
    if (!scales.length) return ["no rating row"];
    for (const scale of scales) {
      const steps = [...scale.querySelectorAll<HTMLElement>(".survey__step")];
      const s = scale.getBoundingClientRect();
      const tops = new Set(steps.map(step => Math.round(step.querySelector(".survey__step-track")!.getBoundingClientRect().bottom)));
      if (tops.size !== 1) failures.push("the columns are not one row");
      let previous: DOMRect | undefined;
      for (const step of steps) {
        const share = step.querySelector<HTMLElement>(".survey__step-share")!.getBoundingClientRect();
        if (share.left < s.left - 1 || share.right > s.right + 1) failures.push("a share label escapes the row");
        if (previous && share.left < previous.right) failures.push("two share labels overlap");
        previous = share;
        const track = step.querySelector<HTMLElement>(".survey__step-track")!.getBoundingClientRect();
        const fill = step.querySelector<HTMLElement>(".survey__step-fill")!.getBoundingClientRect();
        const count = Number(step.getAttribute("aria-label")!.match(/: (\d+) votes?/)![1]);
        const ratio = respondents ? count / respondents : 0;
        if (Math.abs(fill.height - track.height * ratio) > 0.5) failures.push("a fill is not as tall as its share");
      }
    }
    if (document.documentElement.scrollWidth !== document.documentElement.clientWidth) failures.push("horizontal page overflow");
    return failures;
  }, respondents), { message: "a rating reads across one row of columns, each as tall as its share" }).toEqual([]);
  for (const step of await steps.all()) {
    await expect(step).toHaveAccessibleName(/^\d+: \d+ votes?, (?:[<>]?\d+%|less than 1%|more than 99%)(?:, your choice)?$/);
  }
}
