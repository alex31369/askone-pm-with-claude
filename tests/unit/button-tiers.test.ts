import { readFileSync } from "node:fs";
import { parse, type Declaration } from "postcss";
import { describe, expect, it } from "vitest";
import { contrast, themeTokens } from "./support/theme-tokens";

/* The destructive tier (`2026-10-06`, the meeting panel's Close room). It is
 * ghost's twin by design — `design/README.md`, button tiers — so it is pinned
 * against ghost rather than against literals: a change to ghost's shape or its
 * disabled rule has to move danger with it or fail here. The colour pairs it
 * introduces are measured in both palettes, composited the way the browser
 * paints them, because a hover fill sits *under* the label. */

const kit = parse(readFileSync(new URL("../../design/kit.css", import.meta.url), "utf8"));
/** The declarations of every unconditional rule whose selector list includes
 *  `selector`. Rules inside an at-rule are left out: the forced-colours block
 *  (`kit.css` § 27) restyles these tiers only under Windows high contrast and
 *  is read in a browser by `tests/e2e/forced-colors.spec.ts`. */
function declared(selector: string): Record<string, string> {
  const found: Record<string, string> = {};
  let rules = 0;
  kit.walkRules(rule => {
    if (rule.parent?.type !== "root") return;
    if (!rule.selectors.includes(selector)) return;
    rules += 1;
    for (const node of rule.nodes) if (node.type === "decl") found[(node as Declaration).prop] = (node as Declaration).value;
  });
  expect(rules, `design/kit.css has no rule for ${selector}`).toBeGreaterThan(0);
  return found;
}

describe("the destructive button is ghost's twin in rose", () => {
  it("keeps ghost's shape at rest, in rose, so it is findable without a hover", () => {
    const ghost = declared(".btn--ghost");
    const danger = declared(".btn--danger");
    expect(Object.keys(danger).sort()).toEqual(Object.keys(ghost).sort());
    expect(danger.color).toBe("var(--rose)");
    // Same hairline as ghost, with rose where ghost has its control edge.
    expect(danger["box-shadow"]).toBe(ghost["box-shadow"].replace("var(--line-strong)", "var(--rose)"));
  });

  it("answers the pointer with rose's own tint, as ghost answers with text's", () => {
    expect(declared(".btn--ghost:hover:not(:disabled)")).toEqual({ background: "var(--hover)" });
    expect(declared(".btn--danger:hover:not(:disabled)")).toEqual({ background: "var(--rose-hover)" });
  });

  it("goes inert by ghost's own disabled rule, not a copy of it", () => {
    // One rule, so an edit to ghost's disabled edge cannot leave danger's behind.
    let shared = 0;
    kit.walkRules(rule => {
      if (rule.selectors.includes(".btn--ghost:disabled") && rule.selectors.includes(".btn--danger:disabled")) shared += 1;
    });
    expect(shared).toBe(1);
    // And the label colour comes from `.btn:disabled`, which outranks the
    // variant's rose — the same mechanism every other tier relies on.
    expect(declared(".btn:disabled").color).toBe("var(--faint)");
    expect(declared(".btn--danger:disabled").color).toBeUndefined();
  });
});

/** A translucent fill over an opaque surface, as one opaque colour. */
function composite(fill: string, surface: string): string {
  const rgba = fill.match(/^rgba\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d*\.?\d+)\s*\)$/i);
  if (!rgba) throw new Error(`Expected an rgba() fill: ${fill}`);
  const base = surface.slice(1).match(/../g)!.map(channel => parseInt(channel, 16));
  const alpha = Number(rgba[4]);
  return "#" + rgba.slice(1, 4)
    .map((channel, index) => Math.round(Number(channel) * alpha + base[index] * (1 - alpha)).toString(16).padStart(2, "0"))
    .join("");
}

describe("the destructive button reads in both palettes", () => {
  for (const [theme, tokens] of Object.entries(themeTokens)) {
    for (const surface of ["--house", "--panel", "--panel-2"]) {
      it(`${theme}: --rose label on --rose-hover over ${surface} >= 4.5:1`, () => {
        const ratio = contrast(tokens["--rose"], composite(tokens["--rose-hover"], tokens[surface]));
        expect(ratio, `${ratio.toFixed(3)}:1`).toBeGreaterThanOrEqual(4.5);
      });
      it(`${theme}: the rose hairline on ${surface} is a control edge >= 3:1`, () => {
        expect(contrast(tokens["--rose"], tokens[surface])).toBeGreaterThanOrEqual(3);
      });
    }
  }
});
