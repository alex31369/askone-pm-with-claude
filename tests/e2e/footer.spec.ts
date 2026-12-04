import { expect, test } from "@playwright/test";
import { readSeed } from "./support/seeded";
import { expectFooter } from "./support/footer";

// Real public pages, browser tabs and normal development room fixture. No
// participant account, intercepted navigation or simulated browser state.
const seed = readSeed();

test("footer appears on public and authentication screens, never on the projector", async ({ page }) => {
  for (const path of ["/", "/pricing", "/terms", "/privacy", "/sign-in", "/sign-up", `/r/${seed.code}`, `/r/${seed.closedCode}`, "/r/ZZZZZZ"]) {
    await page.goto(path);
    await expectFooter(page);
  }
  for (const code of [seed.code, seed.closedCode]) {
    await page.goto(`/r/${code}/projector`);
    await expect(page.locator(".projector")).toBeVisible();
    await expect(page.getByRole("contentinfo")).toHaveCount(0);
  }
});

test("participant Privacy opens separately and retains draft, queue and scroll position", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 500 });
  await page.goto(`/r/${seed.code}`);
  await expectFooter(page);
  const draft = "Keep this question while I read the privacy policy";
  await page.getByLabel("Ask a question", { exact: true }).fill(draft);
  const privacy = page.getByRole("contentinfo").getByRole("link", { name: "Privacy", exact: true });
  await privacy.scrollIntoViewIfNeeded();
  const before = await page.evaluate(() => ({
    url: location.href, y: scrollY, feed: document.querySelector(".feed")?.scrollTop,
    questions: [...document.querySelectorAll(".qrow__text")].map(element => element.textContent),
  }));
  const opened = page.waitForEvent("popup");
  await privacy.click();
  const policy = await opened;
  try {
    await expect(policy).toHaveURL(/\/privacy$/);
    expect(await policy.evaluate(() => window.opener === null)).toBe(true);
    await expect(page).toHaveURL(before.url);
    await expect(page.getByLabel("Ask a question", { exact: true })).toHaveValue(draft);
    await expect.poll(() => page.evaluate(() => ({
      url: location.href, y: scrollY, feed: document.querySelector(".feed")?.scrollTop,
      questions: [...document.querySelectorAll(".qrow__text")].map(element => element.textContent),
    }))).toEqual(before);
    await expect.poll(() => page.evaluate(() => {
      const content = document.querySelector(".screen__content")!.getBoundingClientRect();
      const footer = document.querySelector(".foot")!.getBoundingClientRect();
      const field = document.querySelector(".field")!.getBoundingClientRect();
      return Math.abs(content.left - footer.left) <= 1 && Math.abs(content.right - footer.right) <= 1
        && footer.top >= field.bottom - 1 && document.documentElement.scrollWidth === document.documentElement.clientWidth;
    })).toBe(true);
  } finally { await policy.close(); }
});
