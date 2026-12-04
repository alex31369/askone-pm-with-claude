import { expect, type Page } from "@playwright/test";

/* Where the keyboard is, a person must see it. A focus ring fails four ways,
   and this reads all four for whatever has focus, with the app's real
   stylesheet:
   - it is not drawn at all (no outline and no two-pixel inset), or drawn in a
     transparent colour;
   - it is faded: opacity dims an outline with its box, as a saving vote's ring
     read 1.66:1 in light until review 013-31;
   - it is drawn outside its control, and an ancestor that clips (`overflow`
     other than visible) throws part of it away: the ring's box, the control's
     box grown by outline-offset + outline-width, is read against the inner box
     of every clipping ancestor, as the closed Room settings disclosure lost
     its whole ring from design stage H1 until review 013-29 (`2026-11-22`) and
     a folded survey's heading until review 013-30;
   - it sits on a box with no size.
   Clerk's own controls are left out: Clerk paints their focus with its own
   box-shadow rings, which `tests/e2e/clerk-contrast.auth.spec.ts` reads. */
type Stop = { done: true; stuck?: string } | { done: false; name: string; failure: string | null };
type Walk = { __ringsSeen?: Set<Element>; __ringsFirst?: Element };

function inspectFocus(): Stop {
  const scope = window as unknown as Walk;
  const element = document.activeElement as HTMLElement | null;
  if (!element || element === document.body || element === document.documentElement) return { done: true };

  const label = (element.getAttribute("aria-label") || element.textContent || element.getAttribute("name") || "")
    .trim().replace(/\s+/g, " ").slice(0, 40);
  const classes = typeof element.className === "string" && element.className.trim()
    ? `.${element.className.trim().split(/\s+/).join(".")}` : "";
  const type = element instanceof HTMLInputElement ? `[type=${element.type}]` : "";
  const name = `${element.tagName.toLowerCase()}${type}${classes} "${label}"`;

  // Back to the first stop is the walk coming round. Back to any other stop,
  // or Tab not moving at all, is a keyboard trap: the walk ends, as a failure,
  // because every control after it is out of reach (review 013-31 #3).
  const seen = scope.__ringsSeen ??= new Set();
  if (seen.has(element)) return element === scope.__ringsFirst ? { done: true } : { done: true, stuck: name };
  seen.add(element);
  scope.__ringsFirst ??= element;

  if (element.closest('[class*="cl-"]')) return { done: false, name, failure: null };
  if (!element.matches(":focus-visible")) return { done: false, name, failure: "reached by Tab but not :focus-visible" };

  // A styled checkbox hides its input and rings the box beside it.
  const ring = element.matches(".check input") ? element.nextElementSibling as HTMLElement : element;
  const style = getComputedStyle(ring);
  // Alpha is the fourth value of `rgba()` or the value after a slash; an opaque
  // colour is serialized `rgb()`, whose last value is blue, not alpha.
  const clear = (colour: string) => colour === "transparent" || /^rgba\([^)]*,\s*0(?:\.0+)?\)$/.test(colour)
    || /\/\s*0(?:\.0+)?\)$/.test(colour);
  const inset = style.boxShadow.split(/,(?![^(]*\))/).some(shadow => {
    if (!/\binset\b/.test(shadow)) return false;
    const colour = shadow.match(/(?:rgba?|color|oklch|lab|lch)\([^)]*\)/)?.[0] ?? "";
    const lengths = shadow.replace(colour, "").match(/-?[\d.]+px/g)?.map(parseFloat) ?? [];
    return (lengths[3] ?? 0) >= 2 && !clear(colour);
  });
  let grow: number;
  if (style.outlineStyle !== "none" && parseFloat(style.outlineWidth) >= 2 && !clear(style.outlineColor)) {
    grow = parseFloat(style.outlineOffset) + parseFloat(style.outlineWidth);
  } else if (inset) {
    grow = 0;
  } else {
    return { done: false, name, failure: `no ring: outline ${style.outlineStyle} ${style.outlineWidth} ${style.outlineColor}; box-shadow ${style.boxShadow}` };
  }

  let opacity = 1;
  for (let node: Element | null = ring; node; node = node.parentElement) opacity *= parseFloat(getComputedStyle(node).opacity);
  if (opacity < 0.99) return { done: false, name, failure: `ring faded: drawn at opacity ${opacity.toFixed(2)}` };

  const box = ring.getBoundingClientRect();
  if (box.width < 1 || box.height < 1) return { done: false, name, failure: `the ring's box has no size (${box.width}x${box.height})` };
  const painted = { left: box.left - grow, top: box.top - grow, right: box.right + grow, bottom: box.bottom + grow };
  for (let parent = ring.parentElement; parent && parent !== document.body; parent = parent.parentElement) {
    const clip = getComputedStyle(parent);
    if (clip.overflowX === "visible" && clip.overflowY === "visible") continue;
    const edge = parent.getBoundingClientRect();
    const inner = { left: edge.left + parseFloat(clip.borderLeftWidth), top: edge.top + parseFloat(clip.borderTopWidth),
      right: edge.right - parseFloat(clip.borderRightWidth), bottom: edge.bottom - parseFloat(clip.borderBottomWidth) };
    if (painted.left < inner.left - 0.5 || painted.top < inner.top - 0.5 || painted.right > inner.right + 0.5 || painted.bottom > inner.bottom + 0.5) {
      const parentClasses = typeof parent.className === "string" && parent.className.trim() ? `.${parent.className.trim().split(/\s+/).join(".")}` : "";
      return { done: false, name, failure: `ring clipped by ${parent.tagName.toLowerCase()}${parentClasses}` };
    }
  }
  return { done: false, name, failure: null };
}

function forget() {
  const scope = window as unknown as Walk;
  delete scope.__ringsSeen;
  delete scope.__ringsFirst;
}

/** The ring of whatever has focus now: null when it is whole. */
export async function focusRingFailure(page: Page): Promise<string | null> {
  await page.evaluate(forget);
  const stop = await page.evaluate(inspectFocus);
  return stop.done ? "nothing has focus" : stop.failure;
}

/** Presses Tab from the top of the page until focus leaves it or comes back
 *  round to the first stop, reading each stop's ring. Returns every stop's
 *  name, so a caller can prove the walk reached what it is about (a walk that
 *  stops early proves nothing), and fails with every broken ring at once, and
 *  on a trap: Tab coming back to any other stop. */
export async function tabThroughRings(page: Page, what: string, limit = 250): Promise<string[]> {
  await page.evaluate(() => {
    const scope = window as unknown as Walk;
    delete scope.__ringsSeen;
    delete scope.__ringsFirst;
    (document.activeElement as HTMLElement | null)?.blur();
  });
  const stops: string[] = [], failures: string[] = [];
  for (let step = 0; step < limit; step++) {
    await page.keyboard.press("Tab");
    const stop = await page.evaluate(inspectFocus);
    if (stop.done) {
      if (stop.stuck) failures.push(`${stop.stuck}: Tab came back here instead of leaving the page (a keyboard trap)`);
      break;
    }
    stops.push(stop.name);
    if (stop.failure) failures.push(`${stop.name}: ${stop.failure}`);
  }
  expect(stops.length, `${what}: the walk ended inside the page after ${limit} stops`).toBeLessThan(limit);
  expect(failures, `${what}: every control the keyboard reaches shows its whole ring`).toEqual([]);
  return stops;
}
