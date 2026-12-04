import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { themeTokens } from "./support/theme-tokens";

// Real root layout, ThemeProvider/Switch and generateViewport. Next request
// adapters/fonts and Clerk/Clarity are mocked; this checks the server render
// contract, while browser specs prove Next turns viewport data into live meta.
const mocks = vi.hoisted(() => ({ cookie: vi.fn(), headers: vi.fn(), clerk: vi.fn(), clarity: vi.fn() }));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: mocks.cookie }), headers: async () => ({ get: mocks.headers }) }));
vi.mock("next/font/google", () => ({
  Figtree: () => ({ variable: "figtree" }), Bricolage_Grotesque: () => ({ variable: "bricolage" }),
}));
vi.mock("@clerk/nextjs", () => ({ ClerkProvider: ({ children }: { children: ReactNode }) => { mocks.clerk(); return children; } }));
vi.mock("@/components/Clarity", () => ({ Clarity: () => { mocks.clarity(); return null; } }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {} }) }));
import RootLayout, { generateViewport } from "@/app/layout";
import { ThemeSwitch } from "@/components/ThemeSwitch";
import { preferenceForChoice, THEME_COOKIE } from "@/lib/theme";

beforeEach(() => { vi.clearAllMocks(); mocks.headers.mockReturnValue("test-nonce"); });
describe("cookie-driven root HTML and viewport", () => {
  it("iframe HTML mounts neither Clerk nor Clarity and reads only the partitioned theme", async () => {
    mocks.headers.mockImplementation(name => name === "x-askone-surface" ? "embed" : "test-nonce");
    mocks.cookie.mockImplementation(name => ({ value: name === "askone-embed-theme" ? "light" : "dark" }));
    const html = renderToStaticMarkup(await RootLayout({ children: createElement(ThemeSwitch) }));
    expect(html).toContain('data-theme="light"');
    expect((await generateViewport()).colorScheme).toBe("light");
    expect(mocks.clerk).not.toHaveBeenCalled(); expect(mocks.clarity).not.toHaveBeenCalled();
    expect(mocks.cookie).not.toHaveBeenCalledWith("askone-theme");
  });
  it("the audience's room keeps Clarity and the site theme but mounts no Clerk UI", async () => {
    mocks.headers.mockImplementation(name => name === "x-askone-surface" ? "room" : "test-nonce");
    mocks.cookie.mockImplementation(name => name === THEME_COOKIE ? { value: "light" } : undefined);
    const html = renderToStaticMarkup(await RootLayout({ children: createElement(ThemeSwitch) }));
    expect(html).toContain('data-theme="light"');
    expect(mocks.clerk).not.toHaveBeenCalled();
    expect(mocks.clarity).toHaveBeenCalledOnce();
    expect(mocks.cookie).toHaveBeenCalledWith("askone-theme");
  });
  it("every member and marketing page still mounts Clerk", async () => {
    mocks.headers.mockImplementation(name => name === "x-askone-surface" ? "web" : "test-nonce");
    mocks.cookie.mockReturnValue(undefined);
    renderToStaticMarkup(await RootLayout({ children: createElement(ThemeSwitch) }));
    expect(mocks.clerk).toHaveBeenCalledOnce();
  });
  it.each([undefined, "light", "dark", "invalid"])("renders the cookie %s without a client guess", async value => {
    mocks.cookie.mockImplementation(name => name === THEME_COOKIE && value ? { value } : undefined);
    const html = renderToStaticMarkup(await RootLayout({ children: createElement(ThemeSwitch) }));
    const viewport = await generateViewport();
    expect(html).toContain('class="figtree bricolage"');
    const explicit = value === "light" || value === "dark";
    if (explicit) {
      expect(html).toContain(`data-theme="${value}"`);
      expect(viewport.colorScheme).toBe(value);
      expect(viewport.themeColor).toBe(themeTokens[value]["--house"]);
    } else {
      expect(html).not.toContain("data-theme=");
      expect(viewport.colorScheme).toBe("dark light");
      expect(viewport.themeColor).toEqual([
        { media: "(prefers-color-scheme: light)", color: themeTokens.light["--house"] },
        { media: "(prefers-color-scheme: dark)", color: themeTokens.dark["--house"] },
      ]);
    }
    expect(html).toContain('class="tabs tabs--segmented" role="group" aria-label="Theme"');
    const choices = [...html.matchAll(/<button([^>]*)>([\s\S]*?)<\/button>/g)];
    expect(choices).toHaveLength(2);
    for (const [index, name] of ["Light", "Dark"].entries()) {
      expect(choices[index][1]).toContain(`aria-label="${name}"`);
      expect(choices[index][1]).toContain(`aria-pressed="${value === name.toLowerCase()}"`);
      expect(choices[index][2]).toContain('aria-hidden="true"');
      expect(choices[index][2]).toContain(index === 0 ? "lucide-sun" : "lucide-moon");
      expect(choices[index][2].replace(/<[^>]+>/g, "")).toBe("");
    }
    expect(html).not.toContain(">System<");
    expect(html).not.toContain("<script");
    expect(html).not.toContain("suppressHydrationWarning");
    expect(mocks.cookie).toHaveBeenCalledWith("askone-theme");
  });
  it.each([
    ["light", "light", "system"], ["dark", "dark", "system"],
    ["light", "dark", "light"], ["dark", "light", "dark"],
  ] as const)("choosing %s on a %s device stores %s", (choice, device, preference) => {
    expect(preferenceForChoice(choice, device)).toBe(preference);
  });
});
