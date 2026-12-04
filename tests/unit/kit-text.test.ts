import { readFileSync } from "node:fs";
import { parse, type Declaration } from "postcss";
import { expect, it } from "vitest";

const kit = parse(readFileSync(new URL("../../design/kit.css", import.meta.url), "utf8"));

// Every new primitive inherits the rule. Enumerate declarations throughout the
// parsed tree, including media queries, so the test is not a list of the three
// surfaces where a screenshot happened to find this defect.
it("makes anywhere wrapping a screen invariant except the cloud's bounded size-to-fit words", () => {
  const wraps: Declaration[] = [];
  kit.walkDecls(/^(overflow-wrap|word-wrap)$/, declaration => { wraps.push(declaration); });
  expect(wraps.length).toBeGreaterThan(0);
  expect(wraps.some(declaration => declaration.prop === "overflow-wrap"
    && declaration.value === "anywhere" && declaration.parent?.type === "rule"
    && declaration.parent.selector === ".screen" && declaration.parent.parent?.type === "root"),
  "The root rule must apply in every viewport, outside keyframes/media queries").toBe(true);
  for (const declaration of wraps) {
    // Cloud labels keep whole words; their text container and length budget
    // shrink a long token, while every other user-authored surface still wraps.
    const cloud = declaration.parent?.type === "rule"
      && declaration.parent.selector === ".survey__word-label > span:first-child";
    expect(declaration.value, declaration.toString()).toBe(cloud ? "normal" : "anywhere");
  }
  kit.walkDecls(/^(word-break|all)$/, declaration => {
    // `all` resets inherited wrapping too. A new reset needs an explicit design
    // decision, instead of silently unprotecting every person-authored string.
    expect(declaration.value, declaration.toString()).toBe("inherit");
  });
});

const nowrapExceptions: Record<string, string> = {
  ".room-brand__address": "The wall address is one machine token, never participant-authored prose.",
  ".room-brand__go": "The room footer's address is one machine token; broken across lines it stops reading as an address and starts reading as two words.",
  ".marquee__url": "The landing's room address is one machine token; broken across lines it splits the six characters a visitor is about to type.",
  ".address": "An address shown as text where nothing can open it (the meeting panel's join, projector and legal addresses) is one machine token a person copies or types.",
  ".projector__url": "The wall's room address is one machine token; it steps its size down to fit its column instead of breaking inside the code.",
  ".btn": "Buttons contain product action labels, never person-authored values.",
  ".mono-action--btn": "Labelled machine actions contain fixed product copy.",
  ".glance": "Compact statistics contain generated codes, counts and dates.",
  ".visually-hidden": "The accessibility-only label has no visible text to wrap.",
  ".field__count": "A characters-left readout is one machine token; broken across two lines `0/300` reads as a limit of thirty.",
  ".survey__count": "Votes and percentage are machine numbers in a fixed comparison column; a percentage must never break inside its digits.",
  ".survey__step-share": "A rating column's share is one machine number above its bar; `100%` broken after its digits reads as two values (call 3, `2026-11-07`).",
};

it("permits unwrapped text only for named exceptions and clamps only an open wall comment", () => {
  const observed = new Set<string>();
  kit.walkDecls(/^(white-space|text-wrap|text-wrap-mode|text-overflow|-webkit-line-clamp|line-clamp)$/, declaration => {
    const openWallComment = declaration.parent?.type === "rule"
      && declaration.parent.selector === ".projector__comment--open p";
    if (declaration.prop === "-webkit-line-clamp" && openWallComment) {
      expect(declaration.value, declaration.toString()).toBe("2");
      return;
    }
    if (declaration.prop === "white-space" && ["normal", "pre-wrap", "pre-line", "break-spaces"].includes(declaration.value)) return;
    if (["text-wrap", "text-wrap-mode"].includes(declaration.prop) && ["wrap", "balance", "pretty", "stable"].includes(declaration.value)) return;
    expect(declaration.prop, declaration.toString()).toBe("white-space");
    expect(declaration.value, declaration.toString()).toBe("nowrap");
    expect(declaration.parent?.type).toBe("rule");
    if (declaration.parent?.type !== "rule") return;
    for (const selector of declaration.parent.selectors) {
      expect(nowrapExceptions[selector], `${selector} disables wrapping without a machine-only reason`).toBeTruthy();
      observed.add(selector);
    }
  });
  expect([...observed].sort()).toEqual(Object.keys(nowrapExceptions).sort());
});

/* The join code's cells are the one place where the rule above must not be
 * extended. Each holds a single character, so "a number is a token, give it
 * `flex: none`" reads as though it applied — and the side-by-side layout
 * beside the demo QR deliberately budgets the six cells 288px when their
 * natural width is 330px (6 x 50px + 5 x 6px gaps). They fit because a flex
 * item shrinks to its content, one 30px glyph. Measured 2026-09-20 on the
 * configured landing: 44.9px cells, 16px clear of the QR, no overflow at ten
 * widths from 390 to 1920. Pin the shrink, because the change that would break
 * it is one a reader of this very file would think correct. */
it("keeps the join code's cells shrinkable, which is what fits them beside the QR", () => {
  const rules: string[] = [];
  kit.walkDecls(/^(flex|flex-shrink|min-width)$/, declaration => {
    if (declaration.parent?.type !== "rule") return;
    if (!declaration.parent.selectors.some(selector => selector.includes(".marquee__cell"))) return;
    rules.push(`${declaration.parent.selector} { ${declaration.prop}: ${declaration.value} }`);
    if (declaration.prop === "flex-shrink") {
      expect(Number(declaration.value), declaration.toString()).toBeGreaterThan(0);
    }
    if (declaration.prop === "flex") {
      // `flex: none` is `0 0 auto`; any other shorthand here must keep a
      // non-zero shrink factor as its second value (or default it to 1).
      expect(declaration.value, declaration.toString()).not.toBe("none");
      const shrink = declaration.value.trim().split(/\s+/)[1];
      if (shrink !== undefined && /^\d*\.?\d+$/.test(shrink)) {
        expect(Number(shrink), declaration.toString()).toBeGreaterThan(0);
      }
    }
  });
  // The embed wall's narrower cells are the proof this is reachable, not theory.
  expect(rules.length, "no .marquee__cell flex rules were read; the selector moved").toBeGreaterThan(0);
});

it("aligns every inline kit icon through its shared primitive", () => {
  const icon = kit.nodes.find(node => node.type === "rule" && node.selector === ".icon");
  expect(icon?.type).toBe("rule");
  if (icon?.type !== "rule") return;
  const declarations = Object.fromEntries(icon.nodes.filter(node => node.type === "decl")
    .map(node => [node.prop, node.value]));
  expect(declarations.display).toBe("inline-block");
  expect(declarations["vertical-align"]).toMatch(/^-\.?\d+(?:\.\d+)?em$/);
});
