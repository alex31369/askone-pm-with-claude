import { expect, type Page } from "@playwright/test";

/** A single layout snapshot per retry, including hit testing: a top-layer
 * surface may cross an overflow:hidden ancestor and must still receive input. */
export async function measureOverlay(page: Page, rowSelector: string, closedHeight?: number) {
  return page.evaluate(({ rowSelector, closedHeight }) => {
    const failures: string[] = [];
    const row = document.querySelector<HTMLElement>(rowSelector);
    const trigger = row?.querySelector<HTMLElement>("button.more");
    const menu = row?.querySelector<HTMLElement>(".overlay--popover, .more__menu");
    const rect = (element: Element) => {
      const { left, top, right, bottom, width, height } = element.getBoundingClientRect();
      return { left, top, right, bottom, width, height };
    };
    if (!row || !trigger) return { failures: ["row or trigger missing"], row: null, menu: null };
    const r = rect(row), t = rect(trigger), m = menu ? rect(menu) : null;
    const clips = [];
    if (closedHeight !== undefined && Math.abs(r.height - closedHeight) > 0.5) failures.push(`row grew: ${closedHeight} -> ${r.height}`);
    if (!menu || !m || !menu.matches(":popover-open")) failures.push("menu is not in the native top layer");
    if (menu && m) {
      if (m.width <= 0 || m.height <= 0 || m.left < 0 || m.right > innerWidth || m.top < 0 || m.bottom > innerHeight) failures.push("menu escapes viewport");
      if (Math.min(Math.abs(m.top - t.bottom), Math.abs(t.top - m.bottom)) > 16) failures.push("menu is not anchored next to its trigger");
      if (trigger.getAttribute("aria-expanded") !== "true") failures.push("trigger does not report expanded");
      for (let ancestor = menu.parentElement; ancestor; ancestor = ancestor.parentElement) {
        const style = getComputedStyle(ancestor);
        if (["hidden", "clip", "auto", "scroll"].includes(style.overflowX) || ["hidden", "clip", "auto", "scroll"].includes(style.overflowY)) {
          clips.push({ className: ancestor.className, rect: rect(ancestor) });
        }
      }
      // Interior corners and every control center catch both ancestor clipping
      // and a later sibling painting over the surface. Rounded ink is excluded.
      const points = [[m.left + 6, m.top + 6], [m.right - 6, m.top + 6], [m.left + 6, m.bottom - 6], [m.right - 6, m.bottom - 6]];
      for (const control of menu.querySelectorAll<HTMLElement>("button,a")) {
        const c = rect(control);
        const style = getComputedStyle(control);
        if (style.boxShadow !== "none" || [style.borderTopWidth, style.borderRightWidth, style.borderBottomWidth, style.borderLeftWidth].some(value => parseFloat(value) > 0)) failures.push("menu item draws a second box");
        if (c.height < 44 || c.width < 44) failures.push("menu control is below the tap floor");
        if (c.left < m.left || c.right > m.right || c.top < m.top || c.bottom > m.bottom) failures.push("menu control escapes its surface");
        if (control.scrollWidth > control.clientWidth + 1) failures.push("menu label is clipped");
        points.push([c.left + c.width / 2, c.top + c.height / 2]);
      }
      for (const [x, y] of points) if (!menu.contains(document.elementFromPoint(x, y))) failures.push(`menu is clipped or covered at ${x},${y}`);
    }
    if (t.width < 44 || t.height < 44) failures.push("trigger is below the tap floor");
    if (document.documentElement.scrollWidth !== document.documentElement.clientWidth) failures.push("horizontal document overflow");
    return { failures, row: r, trigger: t, menu: m, clips };
  }, { rowSelector, closedHeight });
}

export async function expectOverlay(page: Page, rowSelector: string, closedHeight?: number) {
  await expect.poll(async () => (await measureOverlay(page, rowSelector, closedHeight)).failures,
    { message: "Menu floats beside its trigger, without growing the row or clipping" }).toEqual([]);
}

export async function expectDialogGeometry(page: Page) {
  await expect.poll(() => page.evaluate(() => {
    const failures: string[] = [];
    const dialog = document.querySelector<HTMLDialogElement>("dialog:modal");
    if (!dialog) return ["native modal dialog missing"];
    const d = dialog.getBoundingClientRect();
    if (d.left < 0 || d.right > innerWidth || d.top < 0 || d.bottom > innerHeight) failures.push("dialog escapes viewport");
    for (const button of dialog.querySelectorAll("button")) {
      const b = button.getBoundingClientRect();
      if (b.height < 44 || b.width < 44) failures.push("dialog control below tap floor");
      if (b.left < d.left || b.right > d.right || b.top < d.top || b.bottom > d.bottom) failures.push("dialog control escapes its surface");
      if (button.scrollWidth > button.clientWidth + 1) failures.push("dialog label is clipped");
    }
    if (!dialog.contains(document.activeElement)) {
      const a = document.activeElement as HTMLElement | null;
      const where = a ? `${a.tagName.toLowerCase()}${a.className ? "." + String(a.className).split(" ").join(".") : ""}` : "null";
      failures.push(`focus is outside the modal (on ${where}); dialog.open=${dialog.open}, autofocus target=${dialog.querySelector("[data-overlay-autofocus]") ? "present" : "absent"}`);
    }
    if (document.documentElement.scrollWidth !== document.documentElement.clientWidth) failures.push("horizontal document overflow");
    return failures;
  }), { message: "Native dialog and its focused controls fit the viewport" }).toEqual([]);
}
