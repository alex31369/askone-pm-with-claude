import { expandRoomSettings, showConsoleSection } from "./support/host-disclosures";
import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { readAuthSeed, signInAsHost } from "./support/host";
import { insert, remove, rpc, select } from "./support/seeded";
import { expectDialogGeometry, expectOverlay, measureOverlay } from "./support/overlay";

// Real Clerk roles, Next components and development SQL. Only room/question
// creation and closing are seeded; no destructive UI action or email is sent.
const seed = readAuthSeed();
const widths = [320, 390, 1280, 1920, 3840];

async function palette(page: Page, theme: "dark" | "light") {
  await page.context().addCookies([{ name: "askone-theme", value: theme, url: new URL(page.url()).origin }]);
  await page.emulateMedia({ colorScheme: theme });
}

test("E2 native overlays retain geometry, keyboard dismissal and the frozen moderation preview", async ({ page }, testInfo) => {
  test.setTimeout(240_000);
  let [workspace] = await select("workspaces", `clerk_org_id=eq.${seed.hostA.orgId}&select=id`);
  const ownsWorkspace = !workspace;
  if (!workspace) [workspace] = await insert("workspaces", { kind: "organization", clerk_org_id: seed.hostA.orgId });
  let roomId: string | undefined;
  const measurements = [];
  try {
    const code = `E${randomUUID().replaceAll("-", "").slice(0, 5).toUpperCase()}`;
    const [room] = await rpc("open_room", { p_workspace_id: workspace.id, p_code: code,
      p_name: "Overlay geometry", p_moderated: true, p_participant_cap: 100, p_open_limit: 99 });
    roomId = String(room.id);
    const [person] = await rpc("join_room", { p_room_id: roomId, p_token_hash: randomUUID().replaceAll("-", "").repeat(2) });
    await rpc("ask_question", { p_room_id: roomId, p_participant_id: person.id, p_body: "Waiting while the dialog is read", p_request_id: randomUUID() });
    await signInAsHost(page, seed.hostA.email);
    for (const theme of ["dark", "light"] as const) {
      await palette(page, theme);
      for (const width of widths) {
        await page.setViewportSize({ width, height: 900 });
        await page.goto("/rooms");
        const selector = `.table__row:has(.table__link[href="/rooms/${code}"])`;
        const row = page.locator(selector), trigger = row.getByRole("button", { name: "More actions", exact: true });
        await expect(trigger).toBeVisible();
        const before = await measureOverlay(page, selector);
        if (!before.row) throw new Error("Missing baseline row");
        await trigger.press("Enter");
        await expectOverlay(page, selector, before.row.height);
        measurements.push({ theme, width, before: before.row, after: await measureOverlay(page, selector, before.row.height) });
        const menu = row.getByRole("group", { name: "More actions", exact: true });
        await expect(menu.locator('[role="menu"],[role="menuitem"]')).toHaveCount(0);
        await page.keyboard.press("Tab");
        await expect(menu.getByRole("link", { name: "Open projector", exact: true })).toBeFocused();
        await page.keyboard.press("Escape");
        await expect(menu).not.toBeVisible();
        await expect(trigger).toBeFocused();
        await expect(trigger).toHaveAttribute("aria-expanded", "false");
        await trigger.click();
        await page.locator(".page__title").click();
        await expect(menu).not.toBeVisible();
        await expect(trigger).toHaveAttribute("aria-expanded", "false");

        await trigger.click();
        await menu.getByRole("button", { name: "Close room", exact: true }).click();
        const close = page.getByRole("dialog", { name: "Close room", exact: true });
        await expect(close).toBeVisible();
        await expectDialogGeometry(page);
        await expect(close.getByRole("button", { name: "Cancel", exact: true })).toBeFocused();
        await page.keyboard.press("Escape");
        await expect(close).not.toBeVisible();
        await expect(trigger).toBeFocused();

        await page.goto(`/rooms/${code}`);
        await expandRoomSettings(page);
        // K2's three-valued chooser: picking None is the gesture that used to
        // be flipping a switch off. Scoped to its own group.
        const change = page.getByRole("group", { name: "Moderation mode", exact: true })
          .getByRole("button", { name: "No moderation", exact: true });
        await change.click();
        const dialog = page.getByRole("dialog", { name: "Confirm moderation change", exact: true });
        await expect(dialog).toContainText("1 waiting question will become visible to everyone");
        await expect(dialog.getByRole("button", { name: "Cancel", exact: true })).toBeFocused();
        await expectDialogGeometry(page);
        // A modal makes the room inert. A programmatic focus request outside
        // must be ignored too; no hand-written focus trap supplies this.
        await change.evaluate(element => element.focus());
        await expect(dialog.getByRole("button", { name: "Cancel", exact: true })).toBeFocused();
        await page.keyboard.press("Escape");
        await expect(dialog).not.toBeVisible();
        await expect(change).toBeFocused();
        await change.click();
        await expect(dialog).toBeVisible();
        await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
        await expect(change).toBeFocused();

        // Settings and the questions are separate segments on a phone (call 3).
        await showConsoleSection(page, "Questions");
        const banRow = page.locator(".qrow").first();
        const banTrigger = banRow.getByRole("button", { name: "More actions", exact: true });
        await banTrigger.click();
        await banRow.getByRole("button", { name: "Ban participant", exact: true }).click();
        const ban = page.getByRole("dialog", { name: "Confirm the ban", exact: true });
        await expect(ban).toBeVisible();
        await expectDialogGeometry(page);
        await ban.getByRole("button", { name: "Cancel", exact: true }).click();
        await expect(banTrigger).toBeFocused();
      }
    }
    // Let the real polling refresh arrive with another waiting question while
    // the dialog is open. Its snapshot must stay one until reconfirmation.
    await page.getByRole("group", { name: "Moderation mode", exact: true })
      .getByRole("button", { name: "No moderation", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "Confirm moderation change", exact: true });
    await expect(dialog).toContainText("1 waiting question");
    await rpc("ask_question", { p_room_id: roomId, p_participant_id: person.id, p_body: "Arrived after preview", p_request_id: randomUUID() });
    // The poll's proof is the arrivals count, not the row: the console holds a
    // new question behind "1 new question" rather than inserting it
    // (`src/lib/question-arrivals.ts`). Located by class, because the open
    // modal makes the rest of the page inert to role queries.
    await expect(page.locator(".feed-new .btn").filter({ hasText: "1 new question" })).toHaveCount(1, { timeout: 20_000 });
    await expect(page.locator(".qrow__text").filter({ hasText: "Arrived after preview" })).toHaveCount(0);
    await expect(dialog).toContainText("1 waiting question");
    await page.keyboard.press("Escape");
    // Both columns: `moderated` is a projection of `moderation` kept for the
    // pre-K2 code still deployed, and asserting only the projection is how
    // `reset_demo_room` shipped a room that approved every question while
    // reporting itself moderated.
    const [unchanged] = await select("rooms", `id=eq.${roomId}&select=status,moderated,moderation`);
    expect(unchanged).toEqual({ status: "open", moderated: true, moderation: "manual" });
    expect(await select("questions", `room_id=eq.${roomId}&status=eq.pending&select=id`)).toHaveLength(2);
  } finally {
    await testInfo.attach("overlay-geometry", { body: JSON.stringify(measurements, null, 2), contentType: "application/json" });
    if (roomId) await remove("rooms", `id=eq.${roomId}`);
    if (ownsWorkspace) await remove("workspaces", `id=eq.${workspace.id}`);
  }
});

/* Round 18: E2 moved dismissal to the platform, and native `closedby="any"`
 * took over a decision the component used to make. Confirming a change and then
 * dismissing the dialog while the write is in flight hides it — the write still
 * lands, and for moderation-off it publishes every waiting question to the
 * phones and the wall after the host believes they cancelled. Assert the
 * capability (an undismissable dialog refuses every route the person can
 * take), not the `closedby` value, so a different correct repair still passes. */
test("a confirmation whose write is in flight cannot be dismissed", async ({ page }) => {
  test.setTimeout(120_000);
  let [workspace] = await select("workspaces", `clerk_org_id=eq.${seed.hostA.orgId}&select=id`);
  const ownsWorkspace = !workspace;
  if (!workspace) [workspace] = await insert("workspaces", { kind: "organization", clerk_org_id: seed.hostA.orgId });
  let roomId: string | undefined;
  try {
    const code = `B${randomUUID().replaceAll("-", "").slice(0, 5).toUpperCase()}`;
    const [room] = await rpc("open_room", { p_workspace_id: workspace.id, p_code: code,
      p_name: "Busy dialog", p_moderated: true, p_participant_cap: 100, p_open_limit: 99 });
    roomId = String(room.id);
    const [person] = await rpc("join_room", { p_room_id: roomId, p_token_hash: randomUUID().replaceAll("-", "").repeat(2) });
    await rpc("ask_question", { p_room_id: roomId, p_participant_id: person.id, p_body: "Held back on purpose", p_request_id: randomUUID() });
    await signInAsHost(page, seed.hostA.email);

    // The window is one database round trip, so hold the request open rather
    // than racing it: the defect is not timing-dependent, only hard to catch.
    let hold = false;
    let release = () => {};
    const held = new Promise<void>(resolve => { release = resolve; });
    await page.route(`**/rooms/${code}`, async route => {
      if (route.request().method() === "POST" && hold) { hold = false; await held; }
      await route.continue();
    });

    await page.goto(`/rooms/${code}`);
    await expandRoomSettings(page);
    await page.getByRole("group", { name: "Moderation mode", exact: true })
      .getByRole("button", { name: "No moderation", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "Confirm moderation change", exact: true });
    await expect(dialog).toContainText("1 waiting question will become visible to everyone");

    hold = true;
    await dialog.getByRole("button", { name: "Use no moderation", exact: true }).click();
    await expect(dialog.getByRole("button", { name: "Saving…", exact: true })).toBeVisible();

    // Every route out that the person actually has.
    await expect(dialog.getByRole("button", { name: "Cancel", exact: true })).toBeDisabled();
    await page.keyboard.press("Escape");
    await expect(dialog).toBeVisible();
    await page.mouse.click(4, 4);
    await expect(dialog).toBeVisible();
    // `dialog:modal`, not `dialog`: closed overlays stay mounted, so the first
    // one in the document is whichever the console rendered first, not this one.
    expect(await page.evaluate(() => document.querySelectorAll("dialog:modal").length)).toBe(1);

    release();
    await expect(dialog).not.toBeVisible();
    // Both columns. This is the assertion that proves the held write actually
    // landed, so it is the one that must not be satisfied by a write that
    // touched only the projection — which is exactly how `reset_demo_room`
    // shipped a demo room that approved every question while reporting itself
    // moderated (gate 9). Round 9 named this copy as the one left behind after
    // three siblings were widened.
    const [after] = await select("rooms", `id=eq.${roomId}&select=moderated,moderation`);
    expect(after).toEqual({ moderated: false, moderation: "none" });
  } finally {
    if (roomId) await remove("rooms", `id=eq.${roomId}`);
    if (ownsWorkspace) await remove("workspaces", `id=eq.${workspace.id}`);
  }
});
