import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { insert, remove, rpc } from "./support/seeded";

/* Windows high contrast (forced colours) drops every `box-shadow` and repaints
   every background from the system palette. The kit drew control edges and the
   selected states with exactly those two, so under forced colours a focused
   text field had no focus indicator and a voter could not see their own vote
   (design review, `2026-11-06`; confirmed with Chromium's emulation before the
   fix, `2026-11-07`). What survives is a border, an outline, and a colour the
   page sets with `forced-color-adjust: none` from the system palette — so this
   reads those, on the real public room, with the app's real stylesheet.

   The first assertion is the positive control: if the emulation were not
   active the box-shadow would still be there, and every later assertion would
   be measuring the ordinary palette. */

const owned: string[] = [];
test.afterEach(async () => { for (const id of owned.splice(0)) await remove("workspaces", `id=eq.${id}`); });

async function room() {
  const [workspace] = await insert("workspaces", { kind: "organization", clerk_org_id: `org_e2e_forced_${randomUUID()}` });
  owned.push(String(workspace.id));
  const code = `F${randomUUID().replaceAll("-", "").slice(0, 5).toUpperCase()}`;
  const [created] = await rpc("open_room", { p_workspace_id: workspace.id, p_code: code, p_name: "High contrast room",
    p_participant_cap: 100, p_open_limit: 1, p_moderated: false });
  const [author] = await rpc("join_room", { p_room_id: created.id, p_token_hash: randomUUID().replaceAll("-", "").repeat(2) });
  await insert("questions", [
    { room_id: created.id, participant_id: author.id, body: "Which one did I vote for?", status: "approved", vote_count: 2 },
    { room_id: created.id, participant_id: author.id, body: "And which one did I leave alone?", status: "approved", vote_count: 1 },
  ]);
  return code;
}

/* Computed colours as painted: a translucent colour (Chromium's emulated dark
   Highlight is `rgba(0, 230, 255, 0.8)`) is composited over what is under it. */
function channels(css: string) {
  const [r, g, b, a = 1] = css.match(/[\d.]+/g)!.map(Number);
  return { r, g, b, a };
}
function over(top: string, bottom: string): string {
  const upper = channels(top), lower = channels(bottom);
  const mix = (a: number, b: number) => a * upper.a + b * (1 - upper.a);
  return `rgb(${mix(upper.r, lower.r)}, ${mix(upper.g, lower.g)}, ${mix(upper.b, lower.b)})`;
}
/* WCAG contrast of two opaque colours. */
function contrast(first: string, second: string): number {
  const luminance = (css: string) => {
    const [r, g, b] = css.match(/[\d.]+/g)!.slice(0, 3).map(Number).map(value => {
      const channel = value / 255;
      return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const [light, dark] = [luminance(first), luminance(second)].sort((a, b) => b - a);
  return (light + 0.05) / (dark + 0.05);
}

type Painted = { boxShadow: string; outlineStyle: string; outlineWidth: number; borderWidth: number; background: string; borderBottom: string };
async function painted(page: Page, selector: string): Promise<Painted> {
  return page.locator(selector).first().evaluate(element => {
    const style = getComputedStyle(element);
    return {
      boxShadow: style.boxShadow,
      outlineStyle: style.outlineStyle,
      outlineWidth: parseFloat(style.outlineWidth),
      borderWidth: Math.max(...["Top", "Right", "Bottom", "Left"].map(side => parseFloat(style.getPropertyValue(`border-${side.toLowerCase()}-width`)) || 0)),
      background: style.backgroundColor,
      borderBottom: `${style.borderBottomStyle} ${style.borderBottomWidth} ${style.borderBottomColor}`,
    };
  });
}

test("under forced colours, focus, control edges and the voter's own vote stay visible", async ({ page }) => {
  const code = await room();
  await page.goto(`/r/${code}`);
  const cast = page.getByRole("article").filter({ hasText: "Which one did I vote for?" });
  const voted = page.waitForResponse(response => response.request().method() === "POST"
    && new URL(response.url()).pathname === `/r/${code}/participate`);
  await cast.getByRole("button", { name: "Upvote this question" }).click();
  expect((await voted).status()).toBe(200);
  await expect(cast.getByRole("button", { name: "Remove upvote" })).toBeVisible();

  await page.emulateMedia({ forcedColors: "active", colorScheme: "dark" });
  expect(await page.evaluate(() => matchMedia("(forced-colors: active)").matches)).toBe(true);

  const on = await painted(page, ".vote.is-on");
  const off = await painted(page, ".vote:not(.is-on)");
  // Positive control: the platform really dropped the kit's inset edge.
  expect(off.boxShadow).toBe("none");
  // Every vote keeps an edge, and the cast one is told apart by more than a shadow.
  expect(off.borderWidth, "an uncast vote keeps a visible edge").toBeGreaterThanOrEqual(1);
  expect(on.background, "the cast vote is filled differently from an uncast one").not.toBe(off.background);

  // The ask field has an edge at rest and a real focus indicator when focused.
  const field = page.getByRole("textbox", { name: "Ask a question", exact: true });
  expect((await painted(page, ".field__input")).borderWidth, "the ask field keeps its edge").toBeGreaterThanOrEqual(1);
  await field.focus();
  const focused = await painted(page, ".field__input");
  expect(focused.outlineStyle, "a focused field shows an outline").not.toBe("none");
  expect(focused.outlineWidth).toBeGreaterThanOrEqual(2);
  expect((await painted(page, ".field__send")).borderWidth, "the Ask button keeps its edge").toBeGreaterThanOrEqual(1);

  // Where you are: the selected segment and the selected sort tab.
  const live = await painted(page, '.roomviews .tab[aria-current="page"]');
  const answered = await painted(page, '.roomviews .tab:not([aria-current="page"])');
  expect(live.background, "the selected Live segment is filled").not.toBe(answered.background);
  const top = await painted(page, '.tab[aria-selected="true"]');
  const recent = await painted(page, '.tab[aria-selected="false"]');
  expect(top.borderBottom, "the selected sort tab keeps its underline").not.toBe(recent.borderBottom);
  expect(top.borderBottom).toMatch(/^solid 2px/);

  // A boxed button the room page does not render, drawn by the same stylesheet.
  await page.evaluate(() => {
    const holder = document.createElement("div");
    holder.innerHTML = '<button class="btn btn--ghost" id="forced-ghost">Ghost</button><button class="btn btn--danger" id="forced-danger">Danger</button>';
    document.querySelector(".screen")!.appendChild(holder);
  });
  expect((await painted(page, "#forced-ghost")).borderWidth, "a ghost button keeps its edge").toBeGreaterThanOrEqual(1);
  expect((await painted(page, "#forced-danger")).borderWidth, "a danger button keeps its edge").toBeGreaterThanOrEqual(1);

  // A control that keeps the system palette by `forced-color-adjust: none` (the
  // selected segment, the cast vote, a ticked box) keeps its focus ring's colour
  // too, so the ring must name a system colour itself. Each is read where it is
  // painted: inside the segment over its Highlight fill, outside the vote and the
  // box over Canvas, in the dark and the light system palettes (review 013-28,
  // `2026-11-22`: the light ring was brown on light Highlight, 2.55:1). Each
  // ring must also be the system colour itself: a Windows theme can paint
  // Canvas any colour (High Contrast #1's is rgb(45, 50, 54), where AskOne
  // Light's brown ring read 2.2:1, review 013-29), while Chromium emulates only
  // black and white, so 3:1 here alone would not see it. AskOne's theme is set
  // both ways against each system palette, as a person who chose Light or Dark.
  await page.evaluate(() => {
    const holder = document.createElement("div");
    holder.innerHTML = '<label class="check" id="forced-check"><input type="checkbox" checked><span class="check__box" aria-hidden="true">x</span><span class="check__label">Ticked</span></label>';
    document.querySelector(".screen")!.appendChild(holder);
  });
  const combinations = [["dark", "dark"], ["dark", "light"], ["light", "light"], ["light", "dark"]] as const;
  for (const [colorScheme, theme] of combinations) {
    await page.emulateMedia({ forcedColors: "active", colorScheme });
    await page.evaluate(choice => { document.documentElement.dataset.theme = choice; }, theme);
    const label = `${colorScheme} system palette, AskOne ${theme}`;
    const rings = [
      { focus: '.roomviews .tab[aria-current="page"]', ring: '.roomviews .tab[aria-current="page"]', inside: true },
      { focus: ".vote.is-on", ring: ".vote.is-on", inside: false },
      { focus: "#forced-check input", ring: "#forced-check .check__box", inside: false },
    ];
    for (const { focus, ring, inside } of rings) {
      // A vote stays disabled until its own write and refresh settle.
      await expect(page.locator(focus).first()).toBeEnabled();
      await page.keyboard.press("Shift");
      await page.locator(focus).first().focus();
      const read = await page.evaluate(({ focus, ring, inside }) => {
        const element = document.querySelector(ring)!;
        const style = getComputedStyle(element);
        const probe = document.createElement("div");
        probe.style.cssText = `forced-color-adjust: none; background: Canvas; color: ${inside ? "HighlightText" : "CanvasText"}`;
        document.body.appendChild(probe);
        const canvas = getComputedStyle(probe).backgroundColor;
        const system = getComputedStyle(probe).color;
        probe.remove();
        const active = document.activeElement;
        return { visible: document.querySelector(focus)!.matches(":focus-visible"), holder: `${active?.tagName}.${active?.className}`, outline: style.outlineColor,
          outlineStyle: style.outlineStyle, width: parseFloat(style.outlineWidth), fill: style.backgroundColor, canvas, system };
      }, { focus, ring, inside });
      const ground = inside ? over(read.fill, read.canvas) : read.canvas;
      const ratio = contrast(over(read.outline, ground), ground);
      expect(read.visible, `${label}: ${focus} took keyboard focus (focus is on ${read.holder})`).toBe(true);
      expect(read.outlineStyle, `${label}: ${focus} shows a focus outline`).not.toBe("none");
      expect(read.width).toBeGreaterThanOrEqual(2);
      expect(read.outline, `${label}: ${focus} ring is the system's ${inside ? "HighlightText" : "CanvasText"}`).toBe(read.system);
      expect(ratio, `${label}: ${focus} ring ${read.outline} on ${ground}, ${ratio.toFixed(2)}:1`).toBeGreaterThanOrEqual(3);
    }
  }
});
