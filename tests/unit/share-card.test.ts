import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";
import { LANDING_HEADLINE, PITCH, SHARE, SITE_NAME } from "@/lib/metadata";

describe("the share card", () => {
  it("declares the fields that are true of every page, and only those", () => {
    expect(SHARE.openGraph).toEqual({ type: "website", siteName: SITE_NAME, locale: "en" });
    expect(SHARE.twitter).toEqual({ card: "summary_large_image" });
  });

  /* Each of these would be inherited by every page in the app, which is the
   * reason none of them is here — and each fails differently enough to be
   * worth naming rather than lumping into "only those" above.
   *
   * `title` and `description` would outrank each page's own: Next falls back
   * to a page's `title` only while the inherited `openGraph` carries none, so
   * putting one here is exactly how every page ends up unfurling as the
   * landing page. `url` would leave every page claiming to be the site root —
   * `alternates.canonical` is the per-page tag that decides an address.
   * `images` would pin one picture over the file-based image each segment
   * already supplies, including the room's deliberately neutral one. */
  it.each(["title", "description", "url", "images"])("leaves %s to the page", (field) => {
    expect(SHARE.openGraph).not.toHaveProperty(field);
  });

  it("uses one landing claim for the screen, the search snippet and share-card alt, and a title that names the category", () => {
    expect(PITCH).toContain(LANDING_HEADLINE);
    expect(PITCH).toMatch(/AI screening.*every plan within fair use/i);

    const source = (path: string) => readFileSync(join(process.cwd(), path), "utf8");
    expect(source("src/components/screens/Landing.tsx")).toContain("{LANDING_HEADLINE}");
    expect(source("src/app/page.tsx")).toContain("title: { absolute: HOME_TITLE }");
    expect(source("src/app/page.tsx")).toContain("description: PITCH");
    expect(source("src/app/opengraph-image.tsx")).toContain("`${SITE_NAME} — ${LANDING_HEADLINE}`");
  });

  /* Metadata merges **shallowly**: a page that declares `openGraph` at all
   * replaces the layout's whole object. The object it replaces is the resolved
   * one, so a file-based `opengraph-image` has already been merged into it —
   * which means declaring `openGraph` to set a title silently discards the
   * page's own picture, with no error and a card that still renders.
   *
   * Measured on `2026-09-18`: with each page calling a builder, `/pricing`,
   * `/terms` and `/privacy` served no `og:image` at all while `/` kept hers,
   * because `/` is the one page whose image file sits in its own segment.
   *
   * This is a source guard rather than a behavioural one, in the same shape as
   * the currency-literal guard in `marketing-pricing.test.ts`, because the
   * defect is a *way of writing a page*. The browser suite proves the cards
   * are right; this proves nobody can quietly take one apart. */
  it("is the only declaration, and no page under src/app has its own", () => {
    const app = join(process.cwd(), "src", "app");
    const files = (directory: string): string[] =>
      readdirSync(directory, { withFileTypes: true }).flatMap((entry) =>
        entry.isDirectory()
          ? files(join(directory, entry.name))
          : /\.tsx?$/.test(entry.name) ? [join(directory, entry.name)] : []);

    const offenders = files(app).filter((file) =>
      /^\s*(?:openGraph|twitter)\s*:/m.test(readFileSync(file, "utf8")));

    expect(offenders.map((file) => relative(app, file))).toEqual([]);
  });
});
