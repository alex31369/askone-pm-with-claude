import type { Page } from "@playwright/test";

/* Clerk paints its edges and dividers from `colorBorder` at its own alpha and
   in its own colour syntax (`color(srgb … / 0.044)`, `color-mix()`), so the
   only honest reading is the browser's: composite what was painted through a
   1×1 canvas, which resolves every syntax the page itself can paint, and
   compare it with what is under it. Nothing here reads the appearance object
   or a token by name — Clerk's own rules beat a bare element style without a
   word in any log (`2026-11-21`, two of them on its fields).

   - `edge`: a control's boundary (WCAG 2.2 SC 1.4.11, 3:1). Whichever
     identifies it: its ring or border against the surface around it, or its
     own fill against that surface.
   - `divider`: a line between sections, held to the kit's own `--line` on the
     same ground, because "as visible as AskOne's own" is the target.
   - `text`: ink against its own ground, 4.5:1. Only elements that hold text
     of their own are read, so a button's label span is measured, not the
     button's inherited colour.
   - `icon`: a `currentColor` icon that is all a button shows (SC 1.4.11,
     3:1), read from the element's ink like text; with `pseudo`, a mark that
     pseudo-element paints with its background through a mask (Clerk's
     checked tick), read against the element's own fill.
   - `focus`: what focus adds (SC 1.4.11, 3:1): an outline, or a ring drawn
     outside the edge. A resting edge is a border or an inset ring, so it is
     never read here, and an element focus left unmarked reads 1.

   Every visible match is read and the weakest one stands for the probe; no
   match reads as 0, so a renamed class fails instead of passing empty.

   Clerk eases its states in over 0.2 s, so every running transition is let
   finish first and a reading is of the state, not the way into it
   (`2026-11-22`: a focus ring read at the instant of focus was still
   transparent, and a checked box's fill half way to amber). An endless
   animation, such as the code field's caret, is not waited for. */

export type Probe = {
  label: string;
  selector: string;
  kind: "edge" | "divider" | "text" | "icon" | "focus";
  /** The border that paints a divider or a drawer's edge. */
  side?: "top" | "right" | "bottom" | "left";
  /** An edge read against the element's own fill rather than what its
      ancestors paint: a drawer floats over the page on the page's own
      surface, so its fill is what the edge has to stand out from. */
  againstOwnFill?: boolean;
  /** The pseudo-element that paints an `icon` probe's mark. */
  pseudo?: "::before" | "::after";
};

export type Reading = { label: string; kind: Probe["kind"]; ratio: number; floor: number; matches: number; weakest: string };

export function readContrast(page: Page, probes: Probe[]): Promise<Reading[]> {
  return page.evaluate(async (list: Probe[]) => {
    await Promise.all(document.getAnimations().filter(animation => animation instanceof CSSTransition).map(animation => animation.finished.catch(() => undefined)));
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 1;
    const context = canvas.getContext("2d", { willReadFrequently: true })!;
    type Rgb = [number, number, number];
    const pixel = (): Rgb => { const d = context.getImageData(0, 0, 1, 1).data; return [d[0], d[1], d[2]]; };
    const paint = (color: string) => { context.fillStyle = "rgba(0, 0, 0, 0)"; context.fillStyle = color; context.fillRect(0, 0, 1, 1); };
    const linear = (v: number) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
    const luminance = ([r, g, b]: Rgb) => 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
    const ratio = (a: Rgb, b: Rgb) => { const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
    // Every background from the root down, opaque white under all of it.
    const ground = (element: Element, outside: boolean): Rgb => {
      const chain: Element[] = [];
      for (let node = outside ? element.parentElement : element; node; node = node.parentElement) chain.unshift(node);
      context.fillStyle = "#fff"; context.fillRect(0, 0, 1, 1);
      for (const node of chain) paint(getComputedStyle(node).backgroundColor);
      return pixel();
    };
    const over = (under: Rgb, color: string): Rgb => { context.fillStyle = `rgb(${under.join(",")})`; context.fillRect(0, 0, 1, 1); paint(color); return pixel(); };
    const border = (style: CSSStyleDeclaration, side: string) => {
      const width = parseFloat(style.getPropertyValue(`border-${side}-width`));
      return width > 0 && style.getPropertyValue(`border-${side}-style`) !== "none" ? style.getPropertyValue(`border-${side}-color`) : null;
    };
    // The first sharp ring: no blur, a spread, inset or not.
    const ring = (style: CSSStyleDeclaration) => {
      for (const layer of style.boxShadow.split(/,(?![^(]*\))/).map(part => part.trim())) {
        const m = layer.match(/^(.*\))\s+(-?[\d.]+)px\s+(-?[\d.]+)px\s+([\d.]+)px\s+([\d.]+)px/);
        if (m && Number(m[4]) === 0 && Number(m[5]) > 0) return { color: m[1], inset: /\binset\b/.test(layer) };
      }
      return null;
    };
    // Every outset sharp ring: what an outline-free focus style draws.
    const outsetRings = (style: CSSStyleDeclaration) => style.boxShadow.split(/,(?![^(]*\))/).map(part => part.trim())
      .filter(layer => !/\binset\b/.test(layer))
      .flatMap(layer => { const m = layer.match(/^(.*\))\s+(-?[\d.]+)px\s+(-?[\d.]+)px\s+([\d.]+)px\s+([\d.]+)px/); return m && Number(m[4]) === 0 && Number(m[5]) > 0 ? [m[1]] : []; });
    const line = getComputedStyle(document.documentElement).getPropertyValue("--line").trim();
    const ownsText = (element: Element) => [...element.childNodes].some(node => node.nodeType === Node.TEXT_NODE && node.textContent!.trim());
    return list.map(probe => {
      let elements = [...document.querySelectorAll(probe.selector)].filter(element => element.checkVisibility({ visibilityProperty: true }));
      if (probe.kind === "text") elements = elements.filter(ownsText);
      // A divider probe names a family (rows, cells, menu actions) whose first
      // member carries no line above it; only the members that draw one count.
      if (probe.kind === "divider" && probe.side) elements = elements.filter(element => border(getComputedStyle(element), probe.side!));
      const name = (element: Element) => `${[...element.classList].find(c => c.startsWith("cl-")) ?? element.tagName.toLowerCase()} "${(element.textContent ?? "").trim().slice(0, 20)}"`;
      const scores = elements.map(element => ({ element, ...(() => {
        const style = getComputedStyle(element);
        if (probe.kind === "focus") {
          const outer = ground(element, true);
          const marks = [...outsetRings(style), ...(style.outlineStyle !== "none" && parseFloat(style.outlineWidth) > 0 ? [style.outlineColor] : [])];
          return { ratio: Math.max(1, ...marks.map(color => ratio(over(outer, color), outer))), floor: 3 };
        }
        if (probe.kind === "icon" && probe.pseudo) { const under = ground(element, false); return { ratio: ratio(over(under, getComputedStyle(element, probe.pseudo).backgroundColor), under), floor: 3 }; }
        if (probe.kind === "text" || probe.kind === "icon") { const under = ground(element, false); return { ratio: ratio(over(under, style.color), under), floor: probe.kind === "text" ? 4.5 : 3 }; }
        if (probe.kind === "divider") {
          const color = probe.side ? border(style, probe.side) : style.backgroundColor;
          const under = ground(element, !probe.side);
          return { ratio: color ? ratio(over(under, color), under) : 1, floor: ratio(over(under, line), under) - 0.005 };
        }
        // A border or an inset ring is painted over the element's own fill, an
        // outset ring over the surface outside it; either is seen against that
        // surface. Composited over the surface instead, the dark field edge read
        // 3.43 where it paints about 3.2 (review 013-27, `2026-11-22`).
        const fill = ground(element, false), outer = probe.againstOwnFill ? fill : ground(element, true);
        const drawn = (probe.side && border(style, probe.side)) || border(style, "top"), sharp = ring(style);
        const edge = drawn ? over(fill, drawn) : sharp ? over(sharp.inset ? fill : outer, sharp.color) : null;
        return { ratio: Math.max(edge ? ratio(edge, outer) : 1, ratio(fill, outer)), floor: 3 };
      })() }));
      const weakest = scores.reduce<(typeof scores)[number] | null>((low, score) => !low || score.ratio - score.floor < low.ratio - low.floor ? score : low, null);
      return { label: probe.label, kind: probe.kind, ratio: weakest ? Math.round(weakest.ratio * 100) / 100 : 0,
        floor: weakest ? Math.round(weakest.floor * 100) / 100 : probe.kind === "text" ? 4.5 : 3, matches: elements.length,
        weakest: weakest ? name(weakest.element) : "nothing matched" };
    });
  }, probes);
}
