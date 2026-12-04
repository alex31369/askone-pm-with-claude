import { expect, type Page } from "@playwright/test";

/** Every personal screen shares the same external-tab navigation. */
export async function expectFooter(page: Page) {
  const footer = page.getByRole("contentinfo");
  await expect(footer).toHaveCount(1);
  await expect(footer.getByRole("link")).toHaveText(["Pricing", "Docs", "Terms of Use", "Privacy", "Status", "Support"]);
  const destinations = ["/pricing", "/docs", "/terms", "/privacy", "https://staygreen.io/s/askone", "/support"];
  for (const [index, href] of destinations.entries()) {
    const link = footer.getByRole("link").nth(index);
    await expect(link).toHaveAttribute("href", href);
    await expect(link).toHaveAttribute("target", "_blank");
    await expect(link).toHaveAttribute("rel", /\bnoopener\b/);
    await expect(link).toHaveAttribute("rel", /\bnoreferrer\b/);
  }
  await expect(footer).toContainText(`© ${new Date().getFullYear()} HURYN Sp. z o.o. · Essential cookies only`);
}
