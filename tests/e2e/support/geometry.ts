import { expect, type Page } from "@playwright/test";

/** A hidden overflow can make document width pass while losing half a question.
 * Read every wrapped line and its clipping ancestors in the same layout. Scroll
 * regions may scroll vertically; fixed clipping is never acceptable for text. */
export async function expectReadableText(page: Page, selector: string, text: string) {
  await expect.poll(() => page.evaluate(({ selector, text }) => {
    const failures: string[] = [];
    const documentWidth = document.documentElement.clientWidth;
    if (document.documentElement.scrollWidth !== documentWidth) failures.push("document overflows horizontally");
    const element = [...document.querySelectorAll<HTMLElement>(selector)]
      .find(candidate => candidate.textContent?.startsWith(text));
    if (!element) return [...failures, `missing text in ${selector}`];
    const node = [...element.childNodes].find(child => child.nodeType === Node.TEXT_NODE && child.textContent === text);
    if (!node) return [...failures, "the complete question is not rendered as text"];
    const range = document.createRange(); range.selectNodeContents(node);
    const lines = [...range.getClientRects()];
    const box = element.getBoundingClientRect();
    if (lines.length < 2) failures.push("unbroken question did not wrap onto multiple lines");
    if (element.scrollWidth > element.clientWidth + 1) {
      failures.push("text exceeds its own box");
    }
    for (const line of lines) {
      if (line.left < box.left - 1 || line.right > box.right + 1) {
        failures.push("a line escapes the text box");
      }
      // Font ink can extend past a tight line-height. That is readable while
      // overflow is visible; only an actual clipping box loses characters.
      for (let ancestor: HTMLElement | null = element; ancestor; ancestor = ancestor.parentElement) {
        const style = getComputedStyle(ancestor), clip = ancestor.getBoundingClientRect();
        if (["hidden", "clip", "auto", "scroll"].includes(style.overflowX)
          && (line.left < clip.left - 1 || line.right > clip.right + 1)) failures.push("a line is horizontally clipped");
        if (["hidden", "clip"].includes(style.overflowY)
          && (line.top < clip.top - 1 || line.bottom > clip.bottom + 1)) failures.push("a line is vertically clipped");
      }
    }
    return failures;
  }, { selector, text }), { message: `${selector}: every character is readable, without horizontal overflow` }).toEqual([]);
}

/** All rects in one page.evaluate, retried as a complete reading. */
export async function expectConsoleMeasure(page: Page) {
  await expect.poll(() => page.evaluate(() => {
    const column = document.querySelector<HTMLElement>(".page")?.getBoundingClientRect();
    const bar = document.querySelector<HTMLElement>(".bar")?.getBoundingClientRect();
    const width = document.documentElement.clientWidth;
    return {
      viewport: width,
      scroll: document.documentElement.scrollWidth,
      width: column?.width,
      centered: column ? Math.abs(column.left - (width - column.width) / 2) <= 1 : false,
      fullBleedBar: bar ? Math.abs(bar.left) <= 1 && Math.abs(bar.width - width) <= 1 : false,
    };
  }), { message: "The 1200px console is centered inside the full-bleed instrument Bar" })
    .toEqual({ viewport: 3840, scroll: 3840, width: 1200, centered: true, fullBleedBar: true });
}

/** The dashboard's optional native date field and the Bar must fit together.
 * Keep the snapshot available for before/after evidence; every rect is read in
 * this one evaluation, including Clerk's asynchronously mounted controls. */
export async function measureDashboardPhoneGeometry(page: Page, expectedWidth: number) {
  return page.evaluate(({ expectedWidth }) => {
    const failures: string[] = [];
    const rect = (element: HTMLElement | null) => {
      if (!element || !element.checkVisibility({ visibilityProperty: true })) return null;
      const { left, top, right, bottom, width, height } = element.getBoundingClientRect();
      return { left, top, right, bottom, width, height };
    };
    const find = (selector: string) => document.querySelector<HTMLElement>(selector);
    const trailing = find(".bar > .cluster");
    const starts = find('form[aria-label="New room"] input[name="startsAt"][type="datetime-local"]');
    const boxes = {
      form: rect(find('form[aria-label="New room"]')),
      starts: rect(starts),
      bar: rect(find(".bar")),
      brand: rect(find(".bar__mark")),
      trailing: rect(trailing),
      theme: rect(find('.bar [role="group"][aria-label="Theme"]')),
      organization: rect(find(".bar .cl-organizationSwitcherTrigger")),
      user: rect(find(".bar .cl-userButtonTrigger")),
    };
    for (const [name, box] of Object.entries(boxes)) {
      if (!box || box.width <= 0 || box.height <= 0) failures.push(`${name}: missing, hidden or empty`);
    }
    const clientWidth = document.documentElement.clientWidth;
    const scrollWidth = document.documentElement.scrollWidth;
    if (clientWidth !== expectedWidth) failures.push(`viewport is ${clientWidth}, expected ${expectedWidth}`);
    if (scrollWidth !== clientWidth) failures.push(`document scrollWidth ${scrollWidth} exceeds clientWidth ${clientWidth}`);

    // Comparing against the whole trailing cluster would accept a brand
    // vertically centered beside two rows. Find row 1 from the rendered direct
    // children, not their DOM order; the hidden plan badge has no geometry.
    const children = [...(trailing?.children ?? [])]
      .map(child => rect(child as HTMLElement))
      .filter((box): box is NonNullable<typeof box> => !!box && box.width > 0 && box.height > 0)
      .sort((a, b) => a.top - b.top || a.left - b.left);
    const first = children[0];
    const row = first ? children.filter(box => box.top < first.bottom && box.bottom > first.top) : [];
    const firstRow = row.length ? {
      top: Math.min(...row.map(box => box.top)),
      bottom: Math.max(...row.map(box => box.bottom)),
    } : null;
    if (!firstRow) failures.push("trailing cluster has no visible first row");
    if (boxes.brand && firstRow
      && (boxes.brand.top < firstRow.top - 1 || boxes.brand.bottom > firstRow.bottom + 1)) {
      failures.push(`brand ${boxes.brand.top}..${boxes.brand.bottom} is not in row 1 ${firstRow.top}..${firstRow.bottom}`);
    }
    const startsStyle = starts ? getComputedStyle(starts) : null;
    return {
      failures, clientWidth, scrollWidth, boxes, firstRow,
      startsSizing: startsStyle ? {
        minWidth: startsStyle.minWidth,
        width: startsStyle.width,
        flex: startsStyle.flex,
        boxSizing: startsStyle.boxSizing,
      } : null,
    };
  }, { expectedWidth });
}

export async function expectDashboardPhoneGeometry(page: Page, width: number) {
  await expect.poll(async () => (await measureDashboardPhoneGeometry(page, width)).failures,
    { message: `Dashboard fits ${width}px and the brand shares the instrument Bar's first row` }).toEqual([]);
}

export async function expectParticipantMeasure(page: Page) {
  await expect.poll(() => page.evaluate(() => {
    const rect = (selector: string) => document.querySelector<HTMLElement>(selector)?.getBoundingClientRect();
    const column = rect(".screen__content"), head = rect(".roomhead"), feed = rect(".feed"), field = rect(".field"), survey = rect(".survey");
    const width = document.documentElement.clientWidth;
    const failures: string[] = [];
    if (width !== 3840 || document.documentElement.scrollWidth !== width) failures.push("wrong viewport or document overflow");
    if (!column || column.width < 450 || column.width > 720) failures.push("participant reading measure is not between 450 and 720px");
    if (!column || Math.abs(column.left - (width - column.width) / 2) > 1) failures.push("participant column is not centered");
    for (const [name, box] of Object.entries({ head, feed, field })) {
      if (!box || !column || Math.abs(box.left - column.left) > 1 || Math.abs(box.width - column.width) > 1) failures.push(`${name} does not share the content column`);
    }
    if (!survey || !column || survey.width > column.width || Math.abs(survey.left - column.left - (column.right - survey.right)) > 1) {
      failures.push("survey is not centered within the same column");
    }
    return failures;
  }), { message: "Participant head, survey, feed and Ask share one centered reading column at 3840px" }).toEqual([]);
}
