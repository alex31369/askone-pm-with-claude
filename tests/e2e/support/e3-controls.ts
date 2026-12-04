import { expect, type Page } from "@playwright/test";

/** One complete layout per retry: the exit precedes the title and never joins
 * the screen's actions; all links and optional inline controls keep tap size. */
export async function expectDetailNavigation(page: Page) {
  await expect.poll(() => page.evaluate(() => {
    const back = document.querySelector<HTMLAnchorElement>(".page__back");
    const title = document.querySelector<HTMLElement>(".page__title");
    const head = document.querySelector<HTMLElement>(".page__head");
    const failures: string[] = [];
    if (!back || !title || !head) return ["detail navigation missing"];
    const b = back.getBoundingClientRect(), t = title.getBoundingClientRect();
    if (back.tagName !== "A" || back.getAttribute("href") !== "/rooms") failures.push("exit is not a home link");
    if (head.contains(back)) failures.push("exit is in the action row");
    if (b.bottom > t.top || Math.abs(b.left - t.left) > 1) failures.push("exit is not above and aligned with title");
    const controls = [...document.querySelectorAll<HTMLElement>(".page__back, .bar__home, .inline-edit button")]
      .filter(element => element.checkVisibility({ visibilityProperty: true }))
      .map(element => ({ name: element.getAttribute("aria-label") ?? element.textContent,
        box: element.getBoundingClientRect() })).sort((a, b) => a.box.x - b.box.x);
    for (const { name, box } of controls) {
      if (box.height < 44 || box.width < 44) failures.push(`${name}: below 44px tap floor`);
      if (box.left < 0 || box.right > innerWidth) failures.push(`${name}: outside viewport`);
    }
    if (document.documentElement.scrollWidth !== document.documentElement.clientWidth) failures.push("page overflow");
    return failures;
  }), { message: "detail navigation is above the title and controls retain their tap floor" }).toEqual([]);
}

export async function expectThemeIcons(page: Page) {
  const group = page.getByRole("group", { name: "Theme", exact: true });
  await expect(group.getByRole("button")).toHaveCount(2);
  for (const name of ["Light", "Dark"]) {
    const choice = group.getByRole("button", { name, exact: true });
    await expect(choice).toHaveText("");
    await expect(choice.locator('svg[aria-hidden="true"]')).toHaveCount(1);
  }
  await expect.poll(() => page.evaluate(() => {
    const group = document.querySelector<HTMLElement>('[role="group"][aria-label="Theme"]');
    if (!group) return ["theme group missing"];
    const choices = [...group.querySelectorAll<HTMLButtonElement>("button")]
      .map(button => ({ box: button.getBoundingClientRect(), pressed: button.getAttribute("aria-pressed"),
        background: getComputedStyle(button).backgroundColor, color: getComputedStyle(button).color }))
      .sort((a, b) => a.box.x - b.box.x);
    const failures: string[] = [];
    if (choices.length !== 2) return ["theme choices missing"];
    for (const { box } of choices) {
      if (box.height < 44 || box.width < 44) failures.push("theme target below 44px");
      if (box.left < 0 || box.right > innerWidth) failures.push("theme target outside viewport");
    }
    if (choices[0].box.right > choices[1].box.left) failures.push("theme choices overlap");
    if (choices.filter(choice => choice.pressed === "true").length !== 1) failures.push("theme selection missing");
    if (choices[0].background === choices[1].background && choices[0].color === choices[1].color) failures.push("pressed icon is indistinguishable");
    return failures;
  }), { message: "sun and moon retain two distinct, 44px choices" }).toEqual([]);
}
