import { expandRoomSettings, openExports, showConsoleSection, unfoldSurvey } from "./support/host-disclosures";
import { createHash, randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { readAuthSeed, signInAsHost } from "./support/host";
import { insert, remove, rpc, select, update } from "./support/seeded";
import { answerSurveyExtremes } from "./support/survey-extremes";
import { expectSurveyResults } from "./support/survey-results";
import { expectDetailNavigation, expectThemeIcons } from "./support/e3-controls";

/* Real Clerk, navigation, CSS and development Postgres. Fixtures create room
 * content and real survey answers; SQL closing sends no application email.
 * Geometry is collected once per retry, never from separate bounding boxes. */
const seed = readAuthSeed();

async function detailsGeometry(page: Page) {
  await expect.poll(() => page.evaluate(() => {
    const name = document.querySelector('.inline-edit[data-inline-edit="Room name"]')?.closest(".panel__pane");
    const panel = name?.closest("details.panel");
    const moderation = [...(panel?.querySelectorAll(".panel__pane") ?? [])]
      .find(pane => pane.querySelector(".label")?.textContent === "Moderation");
    const description = panel?.querySelector(".room-description");
    if (!name || !panel || !moderation || !description) return ["details missing"];
    const n = name.getBoundingClientRect(), m = moderation.getBoundingClientRect();
    const d = description.getBoundingClientRect(), p = panel.getBoundingClientRect();
    const failures: string[] = [];
    if (m.top < n.bottom - 1 || Math.abs(n.left - m.left) > 1
      || Math.abs(n.width - m.width) > 1) failures.push("settings are not stacked with shared edges");
    if (d.top < Math.max(n.bottom, m.bottom) - 1) failures.push("description is not below both panes");
    if (Math.abs(d.left - p.left) > 2 || Math.abs(d.right - p.right) > 2) failures.push("description lost the full panel width");
    if (document.documentElement.scrollWidth !== document.documentElement.clientWidth) failures.push("horizontal page overflow");
    return failures;
  }), { message: "room settings stack under their disclosure; description retains the full width" }).toEqual([]);
}

async function resultGeometry(page: Page, large = false) {
  await expect.poll(() => page.evaluate(({ large }) => {
    const card = document.querySelector<HTMLElement>(large ? ".survey--large" : ".survey");
    if (!card) return ["survey missing"];
    // A folded survey (call 3) has its one line where the head was; its body
    // keeps the shared edges, and the line starts where the body does.
    const line = card.querySelector<HTMLElement>(".survey__line");
    const parts = (line ? [".survey__options", ".survey__foot"] : [".survey__head", ".survey__options", ".survey__foot"])
      .map(selector => card.querySelector<HTMLElement>(selector));
    if (parts.some(part => !part)) return ["survey body incomplete"];
    const edges = parts.map(part => {
      const r = part!.getBoundingClientRect(), s = getComputedStyle(part!);
      return { left: r.left + parseFloat(s.paddingLeft), right: r.right - parseFloat(s.paddingRight), width: r.width };
    });
    const failures: string[] = [];
    if (edges.some(edge => Math.abs(edge.left - edges[0].left) > 1 || Math.abs(edge.right - edges[0].right) > 1)) failures.push("survey body has different edges");
    if (!large && edges.some(edge => edge.width > 601)) failures.push("survey body exceeds 600px");
    const head = (line ?? parts[0]!).getBoundingClientRect(), c = card.getBoundingClientRect();
    if (Math.abs(head.left - c.left) > 2) failures.push("survey body is not left aligned");
    if (line && Math.abs(head.left + parseFloat(getComputedStyle(line).paddingLeft) - edges[0].left) > 1) failures.push("the folded line and the body do not share their left edge");
    if (large && innerWidth >= 1280 && head.width <= 600) failures.push("projector body lost the wall's width");
    const bars = [...card.querySelectorAll<HTMLElement>(".survey__bar")];
    if (bars.length !== 3) failures.push("result extremes missing");
    for (const [index, bar] of bars.entries()) {
      const fill = bar.querySelector<HTMLElement>(".meter__fill");
      if (!fill) { failures.push("result fill missing"); continue; }
      const b = bar.getBoundingClientRect(), f = fill.getBoundingClientRect();
      if (Math.abs(f.width / b.width - [0.04, 1, 0][index]) > 0.005) failures.push("fixture fill is not 4%, 100%, 0%");
    }
    if (!large) {
      const meters = [...document.querySelectorAll<HTMLElement>(".meters .meter__track")];
      // Closed rooms use Report, whose summary meters have no fill tracks.
      if (document.querySelector(".onair") && !meters.length) failures.push("live console meter track missing");
      for (const meter of meters) if (Math.abs(meter.getBoundingClientRect().height - 3) > 0.1) failures.push("console meter no longer a hairline");
    }
    if (document.documentElement.scrollWidth !== document.documentElement.clientWidth) failures.push("horizontal page overflow");
    return failures;
  }, { large }), { message: "survey body shares its edges and preserves the result extremes" }).toEqual([]);
  await expectSurveyResults(page);
}

async function segmentedGeometry(page: Page) {
  await expect.poll(() => page.evaluate(() => {
    // Only segments a person can see: wider than a phone the console's own
    // section segments are not drawn (call 3).
    const segments = [...document.querySelectorAll<HTMLElement>(".tabs--segmented")]
      .filter(segment => segment.checkVisibility({ visibilityProperty: true }));
    const failures: string[] = [];
    if (!segments.length) failures.push("segments missing");
    for (const segment of segments) {
      const style = getComputedStyle(segment), box = segment.getBoundingClientRect();
      if (!["hidden", "clip"].includes(style.overflowX) || !["hidden", "clip"].includes(style.overflowY)) failures.push("selected child can paint outside segment");
      if (parseFloat(style.borderTopLeftRadius) <= 0 || parseFloat(style.borderTopWidth) < 1) failures.push("segment lost its rounded edge");
      for (const child of segment.querySelectorAll<HTMLElement>(".tab")) {
        const c = child.getBoundingClientRect();
        if (c.left < box.left - 1 || c.right > box.right + 1 || c.height < 44) failures.push("segment control escapes its border or tap floor");
      }
    }
    return failures;
  }), { message: "all segmented primitives clip the selected paint inside their rounded border" }).toEqual([]);
}

/* Round 17: the segmented container clips to its radius, so a focus ring drawn
 * outside the control is thrown away and a keyboard user cannot see where they
 * are. Assert the painted ring stays inside the clip box rather than pinning a
 * particular offset, so a different correct repair still passes. */
async function segmentedFocusRing(page: Page) {
  const tab = page.locator(".tabs--segmented .tab").first();
  await expect(tab).toBeVisible();
  // :focus-visible needs focus to arrive from the keyboard, but tabbing there
  // from the top is not O(1): Chromium resumes sequential navigation from the
  // last clicked element, and this console carries three surveys and a full
  // queue, so any fixed budget is really "is this room small enough today".
  // Land on it, step back, step in — two presses, whatever the page holds.
  await tab.focus();
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Tab");
  await expect.poll(() => page.evaluate(() => {
    const el = document.activeElement as HTMLElement | null;
    const seg = el?.closest<HTMLElement>(".tabs--segmented");
    if (!el || !seg) return [`keyboard focus never reached a segment (stopped on ${
      el ? `${el.tagName.toLowerCase()}${el.className ? "." + String(el.className).split(" ").join(".") : ""}` : "null"})`];
    if (!el.matches(":focus-visible")) return ["focused segment is not :focus-visible"];
    const style = getComputedStyle(el);
    const reach = parseFloat(style.outlineOffset) + parseFloat(style.outlineWidth);
    const t = el.getBoundingClientRect(), s = seg.getBoundingClientRect();
    const failures: string[] = [];
    if (!(parseFloat(style.outlineWidth) > 0) || style.outlineStyle === "none") failures.push("focused segment draws no ring at all");
    // The ring is painted `reach` px beyond the control on every side. The
    // container clips it, so anything past the container edge is invisible.
    if (t.top - reach < s.top - 0.5 || t.bottom + reach > s.bottom + 0.5
      || t.left - reach < s.left - 0.5 || t.right + reach > s.right + 0.5) {
      failures.push(`focus ring reaches ${reach}px past the control and is clipped by the segment`);
    }
    return failures;
  }), { message: "a keyboard user can see which segment has focus" }).toEqual([]);
}

test("E1 console panes, result extremes, segments and exports retain their geometry", async ({ page }) => {
  test.setTimeout(240_000);
  if (!seed.hostA.orgId) throw new Error("E1 needs the host's test organization.");
  let [workspace] = await select("workspaces", `clerk_org_id=eq.${seed.hostA.orgId}&select=id`);
  const ownsWorkspace = !workspace;
  if (!workspace) [workspace] = await insert("workspaces", { kind: "organization", clerk_org_id: seed.hostA.orgId });
  let roomId: string | undefined;
  try {
    const code = `E${randomUUID().replaceAll("-", "").slice(0, 5).toUpperCase()}`;
    const [room] = await rpc("open_room", { p_workspace_id: workspace.id, p_code: code,
      p_name: "Console layout checks", p_moderated: true, p_participant_cap: 100, p_open_limit: 99 });
    roomId = String(room.id);
    await update("rooms", `id=eq.${roomId}`, { description: "Room notes with enough detail to use the whole panel. ".repeat(36) });
    const surveyQuestion = "Which ideas should we carry into the next workshop?";
    const [survey] = await rpc("create_survey", { p_room_id: roomId, p_question: surveyQuestion,
      p_mode: "multiple", p_results_public: true, p_options: ["One respondent", "Every respondent", "No respondents"], p_request_id: randomUUID() });
    const options = await select("survey_options", `survey_id=eq.${survey.id}&select=id&order=position`);
    await rpc("launch_survey", { p_room_id: roomId, p_survey_id: survey.id });
    await answerSurveyExtremes(roomId, String(survey.id), options.map(option => String(option.id)));
    // Enough rows in both views that scrolling cannot be clamped by an empty feed.
    const [person] = await select("participants", `room_id=eq.${roomId}&select=id&limit=1`);
    await insert("questions", Array.from({ length: 12 }, (_, index) => ({ room_id: roomId,
      participant_id: person.id, body: `Question ${index + 1} about the next workshop`, status: "approved" })));
    await signInAsHost(page, seed.hostA.email);
    for (const state of ["open", "closed"] as const) {
      if (state === "closed") await rpc("close_room", { p_room_id: roomId,
        p_recipient_hash: createHash("sha256").update(randomUUID()).digest("hex") });
      for (const palette of ["dark", "light"] as const) {
        await page.context().addCookies([{ name: "askone-theme", value: palette, url: new URL(page.url()).origin }]);
        await page.goto(`/rooms/${code}`);
        await expect(page.getByRole("button", { name: "Edit room name", exact: true })).toBeHidden();
        await expandRoomSettings(page);
        await expect(page.getByRole("button", { name: "Edit room name", exact: true })).toBeVisible();
        // The viewport may still be a phone from the last palette, where the
        // console shows one section at a time (call 3): show the survey's.
        await showConsoleSection(page, state === "open" ? "Surveys" : "Report");
        await expect(page.getByRole("article", { name: surveyQuestion, exact: true }).locator(".survey__count")).toHaveCount(3);
        // Closed, the Report's survey folds to one line (call 3); open it once.
        if (state === "closed") await unfoldSurvey(page.getByRole("article", { name: surveyQuestion, exact: true }));
        for (const width of [360, 390, 720, 721, 768, 960, 961, 1280, 1920, 3840]) {
          await page.setViewportSize({ width, height: 900 });
          // At the phone layout the console is one section at a time (call 3).
          await showConsoleSection(page, "Settings");
          await detailsGeometry(page);
          await expectDetailNavigation(page);
          await expectThemeIcons(page);
          await page.getByRole("button", { name: "Edit room name", exact: true }).click();
          await expectDetailNavigation(page);
          await detailsGeometry(page);
          await page.getByRole("form", { name: "Edit room name", exact: true }).getByRole("button", { name: "Cancel", exact: true }).click();
          await showConsoleSection(page, state === "open" ? "Surveys" : "Report");
          await resultGeometry(page);
          await segmentedGeometry(page);
          if (width === 390) await segmentedFocusRing(page);
        }
        if (state === "open") {
          await openExports(page);
          const exportLink = page.getByRole("link", { name: "Export Q&A", exact: true });
          await expect(exportLink).toHaveClass(/btn--ghost/);
          await expect(exportLink.locator("svg")).toHaveCount(1);
          await page.keyboard.press("Escape");
          await expect(page.getByRole("button", { name: "Export", exact: true })).toBeFocused();
          await page.setViewportSize({ width: 390, height: 900 });
          await showConsoleSection(page, "Surveys");
          await page.getByRole("button", { name: "New survey", exact: true }).click();
          const editor = page.getByRole("form", { name: "New survey", exact: true });
          for (const name of ["Single choice", "Multiple choice"]) {
            await editor.getByRole("button", { name, exact: true }).click();
            await segmentedGeometry(page);
          }
          await editor.getByRole("button", { name: "Cancel", exact: true }).click();
        }
      }
    }
    // A projector uses the same counts with its existing larger type scale.
    await page.goto(`/r/${code}/projector`);
    for (const width of [320, 390, 720, 721, 1920]) {
      await page.setViewportSize({ width, height: 1080 });
      await resultGeometry(page, true);
    }
    await page.goto("/rooms");
    const row = page.locator(".table__row").filter({ has: page.getByRole("link", { name: /Console layout checks/ }) });
    await row.getByRole("button", { name: "More actions", exact: true }).click();
    for (const name of ["Export Q&A", "Export surveys"]) {
      const link = row.getByRole("link", { name, exact: true });
      await expect(link).toHaveClass(/btn--ghost/);
      await expect(link.locator("svg")).toHaveCount(1);
    }
  } finally {
    if (roomId) await remove("rooms", `id=eq.${roomId}`);
    if (ownsWorkspace) await remove("workspaces", `id=eq.${workspace.id}`);
  }
});
