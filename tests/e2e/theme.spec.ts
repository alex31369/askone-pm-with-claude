import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { insert, remove, rpc } from "./support/seeded";
import { BASE_URL } from "./support/server";
import { expectTheme, themeRefresh } from "./support/theme";
import { expectThemeIcons } from "./support/e3-controls";

// Real browser cookies, media queries, Next HTML/viewport and kit CSS. Only room
// creation bypasses the host UI; no theme implementation or response is faked.
const owned: string[] = [];
async function room() {
  const [workspace] = await insert("workspaces", { kind: "organization", clerk_org_id: "org_theme_" + randomUUID() });
  owned.push(String(workspace.id));
  const code = "H" + randomUUID().replaceAll("-", "").slice(0, 5).toUpperCase();
  await rpc("prepare_room", { p_workspace_id: workspace.id, p_code: code,
    p_name: "A workshop with a long room name that must wrap on a phone", p_moderated: true,
    p_starts_at: null, p_starts_tz: null, p_request_id: randomUUID(), p_prepared_limit: 20 });
  return code;
}
test.afterEach(async () => { for (const id of owned.splice(0)) await remove("workspaces", "id=eq." + id); });

for (const device of ["dark", "light"] as const) {
test(`the audience theme choice on a ${device} device repaints immediately and persists until returning to the device`, async ({ page, context }) => {
  const opposite = device === "dark" ? "light" : "dark";
  await page.emulateMedia({ colorScheme: device });
  const code = await room();
  const errors: string[] = [];
  page.on("console", message => { if (message.type() === "error") errors.push(message.text()); });
  await page.goto(`/r/${code}`);
  await expectTheme(page, "system");
  const group = page.getByRole("group", { name: "Theme", exact: true });
  const choice = (theme: "light" | "dark") => group.getByRole("button", { name: theme === "light" ? "Light" : "Dark", exact: true });
  await expect(group.getByRole("button")).toHaveCount(2);
  await expect(choice(device)).toHaveAttribute("aria-pressed", "true");
  await expect(choice(opposite)).toHaveAttribute("aria-pressed", "false");
  expect((await context.cookies()).some(cookie => cookie.name === "askone-theme")).toBe(false);
  await expectThemeIcons(page);

  // Hold the first refresh request: immediate palette and cookie changes must
  // not wait for a server response. The real response is then allowed through.
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  let hold = true;
  await page.route(`**/r/${code}?*`, async route => {
    if (hold && route.request().headers().rsc === "1") await held;
    await route.continue();
  });
  const refreshed = themeRefresh(page);
  try {
    await choice(opposite).focus();
    await page.keyboard.press("Enter");
    await expect(page.locator("html")).toHaveAttribute("data-theme", opposite);
    await expect(page.locator("body")).toHaveCSS("background-color", opposite === "light" ? "rgb(246, 243, 249)" : "rgb(18, 16, 22)");
    await expect(choice(opposite)).toHaveAttribute("aria-pressed", "true");
    const cookie = (await context.cookies()).find(item => item.name === "askone-theme");
    expect(cookie?.value).toBe(opposite);
    expect(cookie?.sameSite).toBe("Lax");
    expect(cookie?.expires).toBeGreaterThan(Date.now() / 1000);
  } finally { hold = false; release(); }
  expect((await refreshed).status()).toBe(200);
  await expectTheme(page, opposite);
  await expectThemeIcons(page);
  await page.reload();
  await expectTheme(page, opposite);
  await expect(choice(opposite)).toHaveAttribute("aria-pressed", "true");

  // The preference remains explicit even when the OS temporarily matches it.
  for (const scheme of [opposite, device] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    await expectTheme(page, opposite);
    await expect(choice(opposite)).toHaveAttribute("aria-pressed", "true");
    expect((await context.cookies()).find(cookie => cookie.name === "askone-theme")?.value).toBe(opposite);
  }

  const response = themeRefresh(page);
  await choice(device).focus();
  await page.keyboard.press("Space");
  expect((await response).status()).toBe(200);
  await expectTheme(page, "system");
  await expect(choice(device)).toHaveAttribute("aria-pressed", "true");
  expect((await context.cookies()).some(cookie => cookie.name === "askone-theme")).toBe(false);
  await page.reload();
  await expectTheme(page, "system");
  await expect(choice(device)).toHaveAttribute("aria-pressed", "true");
  expect(errors.filter(message => /hydrat|did not match/i.test(message))).toEqual([]);
});
}

test("implicit theme follows live device changes and pressing the matching explicit choice restores that behavior", async ({ page, context }) => {
  await context.addCookies([{ name: "askone-theme", value: "light", url: BASE_URL }]);
  await page.goto(`/r/${await room()}`);
  await expectTheme(page, "light");
  await page.emulateMedia({ colorScheme: "light" });
  const group = page.getByRole("group", { name: "Theme", exact: true });
  const light = group.getByRole("button", { name: "Light", exact: true });
  await expect(light).toHaveAttribute("aria-pressed", "true");
  const response = themeRefresh(page);
  await light.click();
  expect((await response).status()).toBe(200);
  for (const scheme of ["light", "dark", "light"] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    await expectTheme(page, "system");
    await expect(page.locator("html")).toHaveCSS("color-scheme", scheme);
    await expect(page.locator("body")).toHaveCSS("background-color", scheme === "light" ? "rgb(246, 243, 249)" : "rgb(18, 16, 22)");
    await expect(group.getByRole("button", { name: "Light", exact: true })).toHaveAttribute("aria-pressed", String(scheme === "light"));
    await expect(group.getByRole("button", { name: "Dark", exact: true })).toHaveAttribute("aria-pressed", String(scheme === "dark"));
    expect((await context.cookies()).some(cookie => cookie.name === "askone-theme")).toBe(false);
  }
});

test("a light 390px public room keeps its title and both 44px theme choices inside the viewport", async ({ page, context }) => {
  await context.addCookies([{ name: "askone-theme", value: "light", url: BASE_URL }]);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/r/${await room()}`);
  await expectTheme(page, "light");
  await expect.poll(async () => page.evaluate(() => {
    const title = document.querySelector(".roomhead__name")!.getBoundingClientRect();
    const group = document.querySelector('.roomhead [role="group"][aria-label="Theme"]')!;
    const buttons = [...group.querySelectorAll("button")].map(button => button.getBoundingClientRect());
    return {
      separate: buttons.every(button => title.right <= button.left || title.bottom <= button.top),
      targets: buttons.length === 2 && buttons.every(button => button.width >= 44 && button.height >= 44 && button.left >= 0 && button.right <= 390),
      overlap: buttons[0].right > buttons[1].left && buttons[0].bottom > buttons[1].top,
      width: document.documentElement.clientWidth,
      scroll: document.documentElement.scrollWidth,
    };
  })).toEqual({ separate: true, targets: true, overlap: false, width: 390, scroll: 390 });
});

test("the projector repaints its own dark foreground and background with a light cookie", async ({ page, context }) => {
  await context.addCookies([{ name: "askone-theme", value: "light", url: BASE_URL }]);
  await page.emulateMedia({ colorScheme: "light" });
  await page.goto(`/r/${await room()}/projector`);
  await expectTheme(page, "light");
  await expect(page.locator(".projector")).toHaveAttribute("data-theme", "dark");
  await expect(page.locator(".projector")).toHaveCSS("background-color", "rgb(18, 16, 22)");
  await expect(page.locator(".projector__title")).toHaveCSS("color", "rgb(241, 238, 246)");
  await expect(page.locator(".projector")).toHaveCSS("color-scheme", "dark");
  await expect(page.locator(".qr__code rect")).toHaveCSS("fill", "rgb(241, 238, 246)");
  await expect(page.locator(".qr__code path")).toHaveCSS("fill", "rgb(18, 16, 22)");
});

test("landing, pricing and legal pages honor explicit Light at 390", async ({ page, context }) => {
  await context.addCookies([{ name: "askone-theme", value: "light", url: BASE_URL }]);
  await page.setViewportSize({ width: 390, height: 844 });
  for (const path of ["/", "/pricing", "/privacy", "/terms"]) {
    await page.goto(path);
    await expectTheme(page, "light");
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  }
});

test.describe("the kit applies to the elements the kit is built from", () => {
  // The cascade bug this pins was invisible for the same reason it was severe:
  // it depended on the *tag*, not the class. `.screen button` is (0,1,1) and
  // outranked every single-class rule in `design/kit.css`, so `.btn`'s weight,
  // `.field__send`'s amber fill, `.field__you`'s underline and `.tab`'s explicit
  // type were discarded on every real <button> while the identical classes on
  // an <a> rendered as designed. Every screenshot looked plausible, because
  // letter-spacing and text-transform are not in the `font` shorthand and
  // survived. Asserted as the invariant rather than as any one value: a kit
  // class means the same thing whichever element wears it.
  test("styles a class the same on a button as on a link", async ({ page }) => {
    await page.goto("/");

    const sampled = await page.evaluate(() => {
      const screen = document.querySelector(".screen")!;
      const read = (tag: string, cls: string) => {
        const el = document.createElement(tag);
        el.className = cls;
        el.textContent = "x";
        screen.appendChild(el);
        // A sentinel behind the sample, so `:last-child` rules do not fire on
        // it. Without this the one class whose only compared property is a
        // border — `.table__row`, whose `:last-child` zeroes it — agreed on
        // both elements for the wrong reason, and sat in the list proving
        // nothing. Checked by re-adding the old reset to a running page: with
        // the sentinel ten of ten classes drift, without it nine.
        const sentinel = document.createElement("span");
        screen.appendChild(sentinel);
        const s = getComputedStyle(el);
        const seen = {
          fontFamily: s.fontFamily, fontSize: s.fontSize, fontWeight: s.fontWeight,
          color: s.color, background: s.backgroundColor, borderBottom: s.borderBottomWidth,
          readingFamily: s.getPropertyValue("--font-body"),
        };
        el.remove();
        sentinel.remove();
        return seen;
      };
      // Every class the kit puts on a <button>, taken from the components
      // rather than from memory: `Btn`, `MonoAction`, `Tab`/`TabChoice`,
      // `FieldSend`, `FieldYou`, `TableRow` and `Vote`. The first two are the
      // ones that ship both ways — each renders an <a> when given `href` — so
      // a QR row was drawing a `mono-action` anchor beside `mono-action`
      // buttons that had lost their colour and underline. `vote` and
      // `table__row` are button-only today; they are here so the next
      // component that gives one an href inherits a pinned invariant.
      //
      // Only the six properties the reset touches are compared. Adding, say,
      // `display` would report drift the reset never caused: an <a> is inline
      // and a <button> inline-block, and a class that sets neither is entitled
      // to differ. The question is whether the reset still outranks the kit.
      return ["btn btn--primary", "btn btn--ghost", "btn btn--danger", "btn btn--sm", "mono-action",
        "mono-action mono-action--icon", "tab", "field__send", "field__you",
        "table__row", "vote"]
        .map(cls => ({ cls, button: read("button", cls), link: read("a", cls) }));
    });

    const normalizeFamily = (value: string) => value.replace(/["'\s]/g, "").toLowerCase();
    for (const { cls, button, link } of sampled) {
      expect(button, `${cls} renders identically on a button and a link`).toEqual(link);
      expect(normalizeFamily(button.fontFamily), `${cls} uses the reading face`).toBe(normalizeFamily(button.readingFamily));
    }
  });
});
