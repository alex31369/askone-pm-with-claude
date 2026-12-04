import { expect, type Page } from "@playwright/test";

export type Preference = "system" | "light" | "dark";
export async function expectTheme(page: Page, theme: Preference) {
  const html = page.locator("html");
  if (theme === "system") {
    await expect(html).not.toHaveAttribute("data-theme");
    await expect(page.locator('meta[name="color-scheme"]')).toHaveAttribute("content", "dark light");
    await expect(page.locator('meta[name="theme-color"]')).toHaveCount(2);
    await expect(page.locator('meta[name="theme-color"][media="(prefers-color-scheme: light)"]')).toHaveAttribute("content", "#F6F3F9");
    await expect(page.locator('meta[name="theme-color"][media="(prefers-color-scheme: dark)"]')).toHaveAttribute("content", "#121016");
  } else {
    await expect(html).toHaveAttribute("data-theme", theme);
    await expect(html).toHaveCSS("color-scheme", theme);
    await expect(page.locator("body")).toHaveCSS("background-color", theme === "light" ? "rgb(246, 243, 249)" : "rgb(18, 16, 22)");
    await expect(page.locator('meta[name="color-scheme"]')).toHaveAttribute("content", theme);
    await expect(page.locator('meta[name="theme-color"]')).toHaveCount(1);
    await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute("content", theme === "light" ? "#F6F3F9" : "#121016");
    await expect(page.locator('meta[name="theme-color"]')).not.toHaveAttribute("media");
  }
}

export function themeRefresh(page: Page) {
  const path = new URL(page.url()).pathname;
  return page.waitForResponse(response => response.request().method() === "GET"
    && new URL(response.url()).pathname === path && response.request().headers().rsc === "1");
}
