import { readFileSync } from "node:fs";
import { parse, type Rule } from "postcss";
import { describe, expect, it } from "vitest";

// Authored typography, not a claim about rendered layout or downloaded fonts.
// Browser checks retain the numeric-column geometry and element parity tests.
const kit = parse(readFileSync(new URL("../../design/kit.css", import.meta.url), "utf8"));
function declarations(selector: string) {
  const rule = kit.nodes.find(node => node.type === "rule" && node.selector === selector) as Rule | undefined;
  expect(rule, `${selector} has an unconditional base rule`).toBeDefined();
  return Object.fromEntries(rule!.nodes.filter(node => node.type === "decl").map(node => [node.prop, node.value]));
}

describe("the approved display and reading faces", () => {
  it("has no mono font voice and reserves uppercase for the projector's status phrases", () => {
    kit.walkDecls(declaration => {
      if (/font/.test(declaration.prop)) expect(declaration.value).not.toMatch(/mono|plex/i);
      if (declaration.prop === "text-transform" && declaration.value === "uppercase") {
        expect(declaration.parent?.type === "rule" && declaration.parent.selector).toBe(".projector__foot");
      }
    });
    expect(declarations(".projector__foot")).toMatchObject({ "font-family": "var(--font-body)", "letter-spacing": "0", "text-transform": "uppercase" });
    expect(declarations(".projector__url")).toMatchObject({ "text-transform": "none", "letter-spacing": "0" });
    for (const path of ["design/tokens.css", "src/app/globals.css", "src/app/layout.tsx"]) {
      expect(readFileSync(new URL(`../../${path}`, import.meta.url), "utf8")).not.toMatch(/plex|--font-mono/i);
    }
  });

  it.each([".label", ".chip", ".bar__tag", ".field__meta", ".strip__stat"])("reads %s as a sentence-case caption", selector => {
    expect(declarations(selector)).toMatchObject({
      "font-family": "var(--font-body)", "font-size": "var(--fs-label)", "font-weight": "var(--fw-medium)",
      "letter-spacing": "0", "text-transform": "none", color: "var(--mute)",
    });
  });

  it("keeps chips round and the live tag in the reading face with stronger weight", () => {
    expect(declarations(".chip")["border-radius"]).toBe("var(--r-pill)");
    expect(declarations(".onair")).toMatchObject({ "font-family": "var(--font-body)", "font-weight": "var(--fw-semibold)", "text-transform": "none" });
  });

  it.each([".table__num", ".qrow__rank", ".vote b", ".survey__count", ".survey__summary", ".projector__rank", ".projector__votes", ".plan__price"])("aligns %s with tabular figures in the reading face", selector => {
    expect(declarations(selector)).toMatchObject({ "font-family": "var(--font-body)", "font-variant-numeric": "tabular-nums" });
  });

  it.each([".meter__value", ".page__title", ".panel__title", ".empty__title", ".survey__question", ".projector__title", ".projector__text", ".projector__note", ".marquee__cell", ".table__code"])("uses the display face for %s", selector => {
    expect(declarations(selector)["font-family"]).toBe("var(--font-display)");
  });
});
