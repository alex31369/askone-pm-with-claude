import { readFileSync } from "node:fs";
import { parse } from "postcss";
import { describe, expect, it, vi } from "vitest";
import { clerkAppearance } from "@/lib/clerk-appearance";
import { themeTokens } from "./support/theme-tokens";

vi.mock("server-only", () => ({}));
import { QR_PNG_COLORS } from "@/lib/qr";

const source = readFileSync(new URL("../../src/lib/clerk-appearance.ts", import.meta.url), "utf8");
describe("Clerk consumes the same CSS tokens in both themes", () => {
  it("defines every var(--x) used anywhere in appearance in both effective token sets", () => {
    const references = [...source.matchAll(/var\((--[\w-]+)\)/g)].map(match => match[1]);
    expect(references.length).toBeGreaterThan(0);
    for (const [theme, tokens] of Object.entries(themeTokens)) {
      for (const reference of references) expect(tokens[reference], `${theme} ${reference}`).toBeDefined();
    }
  });
  it("uses CSS variables for every appearance variable, including colors and radius", () => {
    for (const value of Object.values(clerkAppearance.variables)) expect(value).toMatch(/^var\(--[\w-]+\)$/);
    expect(clerkAppearance.variables.fontFamily).toBe("var(--font-body)");
    expect(clerkAppearance.variables.fontFamilyButtons).toBe("var(--font-body)");
  });
  it("gives recipient pills readable accent text without changing primary button fill or ink", () => {
    expect(clerkAppearance.elements.tagPillContainer).toBe("field__address");
    expect(clerkAppearance.variables.colorPrimary).toBe("var(--amber)");
    expect(clerkAppearance.variables.colorPrimaryForeground).toBe("var(--amber-ink)");
    const kit = parse(readFileSync(new URL("../../design/kit.css", import.meta.url), "utf8"));
    const rules = kit.nodes.filter(node => node.type === "rule" && node.selector === ".cl-tagPillContainer.field__address");
    expect(rules).toHaveLength(1);
    const rule = rules[0];
    if (rule.type !== "rule") throw new Error("Missing unconditional address-pill rule");
    expect(Object.fromEntries(rule.nodes.filter(node => node.type === "decl").map(node => [node.prop, node.value])))
      .toEqual({ color: "var(--amber-text)" });
  });
  it("gives the multi-address container the only edge and focus ring", () => {
    // An object-shape assertion passed while Clerk flattened the nested state
    // styles. Check the supported appearance class hook and parse its real CSS;
    // the authenticated journey remains the proof of the loaded vendor DOM.
    expect(clerkAppearance.elements.tagInputContainer).toBe("field__input field__input--addresses");
    const kit = parse(readFileSync(new URL("../../design/kit.css", import.meta.url), "utf8"));
    const declarations = (selector: string) => {
      const rules = kit.nodes.filter(node => node.type === "rule" && node.selector === selector);
      expect(rules, `Missing unconditional rule: ${selector}`).toHaveLength(1);
      const rule = rules[0];
      if (rule.type !== "rule") throw new Error(`Expected CSS rule: ${selector}`);
      return Object.fromEntries(rule.nodes.filter(node => node.type === "decl").map(node => [node.prop, node.value]));
    };
    const field = ".cl-tagInputContainer.field__input.field__input--addresses";
    expect(declarations(field)).toMatchObject({ border: "1px solid var(--line-strong)", "box-shadow": "none",
      "min-height": "var(--field-addresses-min-height)", "align-items": "center" });
    expect(declarations(`${field}:focus-within`)).toEqual({ "box-shadow": "0 0 0 2px var(--amber-text)" });
    expect(declarations(`${field} > input`)).toMatchObject({ background: "transparent", border: "0", "box-shadow": "none",
      outline: "none", height: "auto", "min-height": "var(--tap)" });
    expect(declarations(`${field} > input:only-child`)["min-height"])
      .toBe("calc(var(--field-addresses-min-height) - 2 * var(--s-2) - 2px)");
  });
  it("hands Clerk's text-bearing elements the readable accent, in state, and leaves filled buttons alone", () => {
    // The rendered contrast check lives in `tests/visual/clerk-amber.spec.ts`,
    // which is deliberately outside `npm run gate` — so the gate would not
    // notice the hook being dropped or a state qualifier being widened. This
    // pins the shape of the repair; the browser pass still proves the colour.
    for (const key of ["navbarButton", "tabButton", "profileSectionPrimaryButton"] as const) {
      expect(clerkAppearance.elements[key].split(" "), key).toContain("clerk-accent");
    }
    // Invite keeps the amber *fill* with --amber-ink on it, which already
    // passes; handing it the dim accent would erase the loudest control there.
    expect(clerkAppearance.elements).not.toHaveProperty("formButtonPrimary");
    const kit = parse(readFileSync(new URL("../../design/kit.css", import.meta.url), "utf8"));
    const rules = kit.nodes.filter(node => node.type === "rule" && node.selector.includes(".clerk-accent"));
    const selectors = rules.flatMap(rule => rule.type === "rule" ? rule.selector.split(",").map(one => one.trim()) : []);
    // Every accent selector carries its state. An unqualified `.cl-navbarButton`
    // or `.cl-tabButton` would repaint the inactive items, which Clerk draws in
    // its muted foreground and which are correct as they are.
    expect(selectors).toContain(".cl-navbarButton.clerk-accent.cl-active");
    expect(selectors).toContain('.cl-tabButton.clerk-accent[aria-selected="true"]');
    expect(selectors.filter(one => one.startsWith(".cl-navbarButton")).every(one => one.includes(".cl-active"))).toBe(true);
    expect(selectors.filter(one => one.startsWith(".cl-tabButton")).every(one => one.includes("aria-selected"))).toBe(true);
    for (const rule of rules) {
      if (rule.type !== "rule") continue;
      for (const node of rule.nodes) {
        if (node.type !== "decl") continue;
        // --panel-2 is the surface Clerk already builds the navbar from, so
        // naming it here would be certified at 4.5 and invisible.
        if (node.prop === "color") expect(node.value, rule.selector).toBe("var(--amber-text)");
        if (node.prop === "background") expect(node.value, rule.selector).toBe("var(--panel)");
      }
    }
  });
  it("pins PNG and SVG QR colors independently of both page palettes", () => {
    for (const tokens of Object.values(themeTokens)) {
      expect(tokens["--qr-paper"]).toBe(QR_PNG_COLORS.light);
      expect(tokens["--qr-ink"]).toBe(QR_PNG_COLORS.dark);
    }
  });
});
