import { expect, test } from "@playwright/test";
import { openOrganizationProfile, readAuthSeed, seedSecondOpenRoom, signInAsHost } from "./support/host";
import { BASE_URL } from "./support/server";
const seed = readAuthSeed();

test("host and moderator receive live questions, pin/answer them, and host exports/closes", async ({ browser }) => {
  test.setTimeout(150_000);
  const code = await seedSecondOpenRoom(seed.hostA, "Feature regression session");
  const hostContext = await browser.newContext(), modContext = await browser.newContext(), audienceContext = await browser.newContext();
  try {
    const host = await hostContext.newPage(), moderator = await modContext.newPage(), audience = await audienceContext.newPage();
    await signInAsHost(host, seed.hostA.email); await host.goto(`${BASE_URL}/rooms/${code}`);
    await signInAsHost(moderator, seed.moderator.email); await moderator.goto(`${BASE_URL}/rooms/${code}`);
    await audience.goto(`${BASE_URL}/r/${code}`);
    const firstRowTop = () => host.evaluate(() => document.querySelector(".qrow")!.getBoundingClientRect().top);
    await expect(host.locator(".qrow")).toHaveCount(1);
    const before = await firstRowTop();
    const text = "A live question for every moderator";
    await audience.getByLabel("Ask a question").fill(text);
    const sent = audience.waitForResponse(r => r.request().method() === "POST" && r.url().endsWith("/participate"));
    await audience.getByRole("button", { name: "Ask", exact: true }).click(); expect((await sent).status()).toBe(200);
    const hostRow = host.locator(".qrow").filter({ hasText: text }), modRow = moderator.locator(".qrow").filter({ hasText: text });
    // Both consoles already hold the seeded waiting question, so the arrival
    // waits behind a count instead of pushing that row down under a pointer
    // (`src/lib/question-arrivals.ts`); the row already there does not move.
    for (const page of [host, moderator]) {
      await expect(page.getByRole("button", { name: "1 new question" })).toBeVisible({ timeout: 15_000 });
      await expect(page.locator(".qrow").filter({ hasText: text })).toHaveCount(0);
    }
    expect(Math.abs(await firstRowTop() - before)).toBeLessThanOrEqual(1);
    for (const page of [host, moderator]) await page.getByRole("button", { name: "1 new question" }).click();
    await expect(hostRow).toBeVisible(); await expect(modRow).toBeVisible();
    await expect(host.getByRole("button", { name: "1 new question" })).toHaveCount(0);
    await modRow.getByRole("button", { name: "Approve", exact: true }).click();
    await expect(modRow.getByRole("button", { name: "Pin", exact: true })).toBeVisible();
    await modRow.getByRole("button", { name: "Pin", exact: true }).click();
    await expect(audience.getByText("Up next", { exact: true })).toBeVisible({ timeout: 15_000 });
    await modRow.getByRole("button", { name: "Mark answered", exact: true }).click();
    await expect(audience.locator(".qrow").filter({ hasText: text })).toHaveCount(0, { timeout: 15_000 });
    const publicAnswered = audience.getByRole("link", { name: "Answered (1)", exact: true });
    await expect(publicAnswered).toBeVisible();
    await publicAnswered.click();
    await expect(audience.locator(".qrow").filter({ hasText: text }).getByText("Answered", { exact: true })).toBeVisible();
    await expect(hostRow).toHaveCount(0, { timeout: 15_000 });
    const answeredTab = host.getByRole("link", { name: "Answered (1)", exact: true });
    await expect(answeredTab).toBeVisible({ timeout: 15_000 });
    await answeredTab.click();
    await expect(host).toHaveURL(new RegExp(`/rooms/${code}\\?.*view=answered`));
    const hostAnsweredRow = host.locator(".qrow").filter({ hasText: text });
    await expect(hostAnsweredRow.getByText("Answered", { exact: true })).toBeVisible();
    await expect(hostAnsweredRow.getByRole("button", { name: "Mark unanswered", exact: true })).toBeVisible();
    const exported = await host.request.get(`/rooms/${code}/export`);
    expect(exported.status()).toBe(200); expect(await exported.text()).toContain(text); expect(exported.headers()["content-disposition"]).toContain("attachment");
    expect((await moderator.request.get(`/rooms/${code}/export`)).status()).toBe(404);
    expect((await audience.request.get(`/rooms/${code}/export`)).status()).toBe(404);
    await host.setViewportSize({ width: 390, height: 844 });
    const overflow = await host.evaluate(() => [...document.querySelectorAll("body *")]
      .filter(element => element.getBoundingClientRect().right > document.documentElement.clientWidth + 1)
      .slice(0, 12).map(element => ({ tag: element.tagName, class: element.className, right: element.getBoundingClientRect().right })));
    expect(overflow).toEqual([]);
    await host.getByRole("button", { name: "Close room", exact: true }).click();
    // The confirm repeats the action's name, in the destructive tier (2026-10-06).
    await host.getByRole("dialog", { name: "Close room", exact: true }).getByRole("button", { name: "Close room", exact: true }).click();
    await expect(host.getByRole("button", { name: "Reopen for participants", exact: true })).toBeVisible({ timeout: 20_000 });
    await expect(host.getByText("Email delivery is not configured", { exact: true })).toBeVisible();
    await expect(audience.getByLabel("Ask a question")).toBeDisabled({ timeout: 15_000 });
    await host.goto(`${BASE_URL}/rooms`);
    await openOrganizationProfile(host, "Organization logo");
    await expect(host.getByRole("heading", { name: "Organization logo", exact: true })).toBeVisible();
    const retired = await moderator.request.get("/rooms/settings", { maxRedirects: 0 });
    expect(retired.status()).toBe(308);
    expect(new URL(retired.headers().location, moderator.url()).pathname).toBe("/rooms");
  } finally { await Promise.all([hostContext.close(), modContext.close(), audienceContext.close()]); }
});
