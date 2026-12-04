import { readFileSync } from "node:fs";
import { parse, type Declaration } from "postcss";
import { describe, expect, it } from "vitest";
import { darkPalette, lightPalette, sharedTokens } from "./support/theme-tokens";

/* The design method's floor for a kit: a type scale with line heights and
 * weights, a spacing scale, radii, an elevation scale, motion durations and
 * easing, a z-index scale, control heights, and icons with sizes and stroke —
 * each a token, with a test that every name exists (design review
 * `2026-11-06`: elevation, z-index, control heights, icon size and stroke and
 * font weights were missing, and `z-index: 20` and `transition: opacity .2s
 * ease` sat in kit.css as literals). */

const kit = parse(readFileSync(new URL("../../design/kit.css", import.meta.url), "utf8"));

const shared = [
  "--font-display", "--font-body",
  "--fs-display-l", "--fs-display-m", "--fs-display-s", "--fs-display-xs", "--fs-body", "--fs-body-s", "--fs-caption", "--fs-label",
  "--fs-numeral-l", "--fs-numeral-m", "--fs-numeral-s", "--fs-wall-label", "--fs-wall-address",
  "--lh-tight", "--lh-body", "--lh-prose",
  "--fw-regular", "--fw-medium", "--fw-semibold", "--fw-bold",
  ...Array.from({ length: 10 }, (_, index) => `--s-${index + 1}`),
  "--r-1", "--r-2", "--r-3", "--r-pill",
  "--dur", "--dur-lamp", "--ease",
  "--z-base", "--z-float",
  "--tap", "--h-bar",
  "--icon-s", "--icon-m", "--icon-l", "--icon-stroke",
];
// Elevation is a step of the ground, so it belongs to each palette: a projector
// re-scopes the dark set, and an alias declared once on :root would not follow.
const perPalette = ["--elevation-0", "--elevation-1", "--elevation-2", "--elevation-3"];

describe("the kit's token floor", () => {
  it.each(shared)("declares %s once for every set", name => {
    expect(sharedTokens[name], `${name} is missing from tokens.css :root`).toBeTruthy();
  });
  it.each(perPalette)("declares %s in the dark and the light palette", name => {
    expect(darkPalette[name]).toBeTruthy();
    expect(lightPalette[name]).toBeTruthy();
  });

  it("draws weight, layer and duration from the tokens, never from a literal", () => {
    const literals: string[] = [];
    kit.walkDecls((declaration: Declaration) => {
      const where = `${declaration.parent?.type === "rule" ? declaration.parent.selector : "?"} { ${declaration.toString()} }`;
      if (declaration.prop === "font-weight" && !/^(var\(--fw-[\w-]+\)|inherit)$/.test(declaration.value)) literals.push(where);
      if (declaration.prop === "z-index" && !/^var\(--z-[\w-]+\)$/.test(declaration.value)) literals.push(where);
      if (/^(transition|transition-duration|animation|animation-duration)$/.test(declaration.prop)
        && /(?<![\w-])\d*\.?\d+m?s\b/.test(declaration.value.replace(/var\([^)]*\)/g, ""))) literals.push(where);
    });
    expect(literals).toEqual([]);
  });
});

/* --faint (2.81:1 on the dark panel, 3.63:1 on the light one) is under the
 * 4.5:1 text needs, so it may colour only what nobody has to read: a disabled
 * control, which WCAG 1.4.3 exempts, and a decorative glyph whose row already
 * says what it is. Placeholders, ranks, an inline edit's empty value and the
 * plan price's small print were all --faint until `2026-11-07` (design review
 * `2026-11-06`); every readable text now takes --mute. */
const faintAllowed: Record<string, string> = {
  ".btn:disabled": "a disabled control (WCAG 1.4.3 inactive component)",
  ".tabs--segmented .tab:disabled": "a disabled segment",
  '.tabs--segmented .tab[aria-disabled="true"]': "a refused segment that must keep focus",
  ".table__chev": "a decorative chevron on a row whose name is the link",
  ".compare__item .icon": "the landing's before column: a decorative bullet beside its sentence",
};

it("keeps --faint for disabled controls and decorative glyphs", () => {
  const used = new Set<string>();
  kit.walkDecls((declaration: Declaration) => {
    if (!declaration.value.includes("var(--faint)")) return;
    expect(declaration.parent?.type).toBe("rule");
    if (declaration.parent?.type !== "rule") return;
    for (const selector of declaration.parent.selectors) {
      expect(faintAllowed[selector], `${selector} paints readable text in --faint; use --mute`).toBeTruthy();
      used.add(selector);
    }
  });
  expect([...used].sort()).toEqual(Object.keys(faintAllowed).sort());
});
