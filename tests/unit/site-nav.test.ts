import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { SiteNav } from "@/components/screens/SiteNav";

/* The bar on every public page (owner, 2026-10-06): signed out it is
   "AskOne · Pricing · Sign in · Start free"; signed in, the mark goes to the
   organization's rooms and the way in becomes Your rooms. The browser test in
   tests/e2e/landing.spec.ts walks the signed-out bar across the pages. */
const html = (signedIn: boolean, current?: "home" | "pricing") => renderToStaticMarkup(createElement(SiteNav, { signedIn, current }));
const links = (markup: string) => [...markup.matchAll(/<a[^>]*href="([^"]*)"[^>]*>([^<]*)</g)].map(([, href, text]) => [text.trim(), href]);

describe("SiteNav", () => {
  it("offers a visitor the way in, with the mark as the way home", () => {
    expect(links(html(false))).toEqual([["AskOne", "/"], ["Pricing", "/pricing"], ["Sign in", "/sign-in"], ["Start free", "/sign-up"]]);
  });

  it("takes a signed-in member to their rooms from the mark and the button", () => {
    expect(links(html(true))).toEqual([["AskOne", "/rooms"], ["Pricing", "/pricing"], ["Your rooms", "/rooms"]]);
  });

  it("never links the pricing page to itself", () => {
    expect(links(html(false, "pricing")).map(([text]) => text)).toEqual(["AskOne", "Sign in", "Start free"]);
  });

  // Owner, 2026-11-08: "Pricing and Sign in at the top of the landing page
  // should be links." As ghost buttons they put two boxes beside the primary,
  // and at the small size they were 35px tall at 390.
  const classOf = (markup: string, text: string) => markup.match(new RegExp(`<a[^>]*class="([^"]*)"[^>]*>${text}<`))?.[1];
  it.each([false, true])("draws one boxed control, the primary, and the rest as text links (signed in: %s)", signedIn => {
    const markup = html(signedIn);
    expect(classOf(markup, "Pricing")).toBe("lander__link");
    if (!signedIn) expect(classOf(markup, "Sign in")).toBe("lander__link");
    const boxed = [...markup.matchAll(/class="(btn[^"]*)"/g)].map(([, cls]) => cls);
    expect(boxed).toHaveLength(1);
    expect(boxed[0]).toContain("btn--primary");
  });

  it("gives the bar's text link a 44px target and no box, in tokens", () => {
    const rule = readFileSync("design/kit.css", "utf8").match(/\.lander__link \{([^}]*)\}/)?.[1] ?? "";
    expect(rule).toContain("min-height: var(--tap)");
    expect(rule).toContain("color: var(--text)");
    expect(rule).not.toMatch(/box-shadow|border:|background/);
  });
});

describe("PublicLayout owns the frame of the reading pages", () => {
  // L12 review 1: /docs/zoom and /docs/chatgpt kept their own Screen under the
  // layout's, so the Zoom listing's guide showed two footers and two
  // full-height screens. The layout provides Screen (and its footer) once.
  const pages = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap(entry =>
    entry.isDirectory() ? pages(join(dir, entry.name)) : entry.name === "page.tsx" ? [join(dir, entry.name)] : []);
  // Until 2026-10-07 the `\b` below was a literal backspace byte, written
  // through a shell into the file, so the pattern could match nothing and every
  // case passed whatever a page rendered (the generator
  // rule). The probe proves the pattern finds the Screen it is looking for.
  const SCREEN = /<Screen\b/;
  it("finds the layout's own Screen, so the absences below are not vacuous", () => {
    expect(readFileSync("src/components/screens/PublicLayout.tsx", "utf8")).toMatch(SCREEN);
  });
  it.each(["src/app/docs", "src/app/privacy", "src/app/terms", "src/app/support"].flatMap(pages))("%s renders no Screen of its own", file => {
    expect(readFileSync(file, "utf8")).not.toMatch(SCREEN);
  });
});
