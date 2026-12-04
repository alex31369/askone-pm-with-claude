import { openNewRoom, expandRoomSettings } from "./support/host-disclosures";
import { randomUUID } from "node:crypto";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { readAuthSeed, signInAsHost, type TestHost } from "./support/host";
import { insert, remove, rpc, select, update } from "./support/seeded";
import { expectOverlay } from "./support/overlay";
import { expectStartsField } from "./support/date-time";

/* Real Clerk sign-in, browser controls, Next actions and development Postgres.
 * Fixture setup supplies Live/Past rows; it does not fake member authorization.
 * The retry test commits the real Prepare action, then drops its first response
 * to model an uncertain connection. Cleanup removes only rows this file owns. */
const seed = readAuthSeed();
const ownedRooms: string[] = [];
const ownedWorkspaces: string[] = [];

async function workspaceFor(host: TestHost): Promise<string> {
  if (!host.orgId) throw new Error("Prepared-room auth tests require the host's test organization.");
  const existing = await select("workspaces", `clerk_org_id=eq.${host.orgId}&select=id`);
  if (existing[0]) return String(existing[0].id);
  const [workspace] = await insert("workspaces", { kind: "organization", clerk_org_id: host.orgId });
  ownedWorkspaces.push(String(workspace.id));
  return String(workspace.id);
}

async function fixture(workspaceId: string, status: "prepared" | "open" | "closed", name: string) {
  const code = `T${randomUUID().replaceAll("-", "").slice(0, 5).toUpperCase()}`;
  let room: Record<string, unknown>;
  if (status === "closed") {
    [room] = await insert("rooms", {
      workspace_id: workspaceId, code, name, status,
      opened_at: "2026-09-14T10:00:00Z", closed_at: "2026-09-14T11:00:00Z",
      purge_after: "2026-10-14T11:00:00Z", moderated: true, participant_cap: 100,
    });
  } else if (status === "prepared") {
    [room] = await rpc("prepare_room", {
      p_workspace_id: workspaceId, p_code: code, p_name: name, p_moderated: true,
      p_starts_at: null, p_starts_tz: null, p_request_id: randomUUID(), p_prepared_limit: 20,
    });
  } else {
    [room] = await rpc("open_room", {
      p_workspace_id: workspaceId, p_code: code, p_name: name, p_moderated: true,
      // Role tests own this Live row even if another spec left host A a room.
      // The product's quota is exercised by host B's real action below.
      p_participant_cap: 100, p_open_limit: 99, p_request_id: randomUUID(),
    });
  }
  ownedRooms.push(String(room.id));
  return { id: String(room.id), code, name };
}

test.afterEach(async () => {
  for (const id of ownedRooms.splice(0)) await remove("rooms", `id=eq.${id}`);
  for (const id of ownedWorkspaces.splice(0)) await remove("workspaces", `id=eq.${id}`);
});

function written(page: Page) {
  const pathname = new URL(page.url()).pathname;
  return page.waitForResponse((response) => response.request().method() === "POST"
    && new URL(response.url()).pathname === pathname
    && !!response.request().headers()["next-action"]);
}

async function clickAndWrite(page: Page, button: Locator) {
  const response = written(page);
  await button.click();
  expect((await response).status()).toBe(200);
}

function group(page: Page, name: "Live" | "Upcoming" | "Past") {
  return page.locator(".panel").filter({ has: page.getByRole("heading", { name, exact: true }) });
}

function row(page: Page, name: string) {
  return page.locator(".table__row").filter({ has: page.getByText(name, { exact: true }) });
}

async function box(locator: Locator) {
  const bounds = await locator.boundingBox();
  expect(bounds).not.toBeNull();
  return bounds!;
}

async function noPhoneOverflow(page: Page) {
  expect(page.viewportSize()?.width).toBe(390);
  const { client, scroll } = await page.evaluate(() => ({
    client: document.documentElement.clientWidth, scroll: document.documentElement.scrollWidth,
  }));
  expect(client).toBe(390);
  expect(scroll).toBe(client);
}

async function dashboardGeometry(page: Page) {
  const boxes = await Promise.all(["Live", "Upcoming", "Past"].map((name) => box(group(page, name as "Live" | "Upcoming" | "Past"))));
  for (let index = 1; index < boxes.length; index += 1) {
    expect(Math.abs(boxes[index].x - boxes[0].x)).toBeLessThanOrEqual(1);
    expect(boxes[index].y).toBeGreaterThanOrEqual(boxes[index - 1].y + boxes[index - 1].height);
  }
  await noPhoneOverflow(page);
}

async function menuGeometry(page: Page, roomRow: Locator) {
  const href = await roomRow.locator(".table__link").getAttribute("href");
  await expectOverlay(page, `.table__row:has(.table__link[href="${href}"])`);
  expect(await roomRow.evaluate((element) => {
    const link = element.querySelector(".table__link")!;
    const actions = element.querySelector(".table__actions")!;
    return link.parentElement === actions.parentElement && !link.querySelector("a,button,input");
  })).toBe(true);
  await noPhoneOverflow(page);
}

async function preparedGeometry(page: Page) {
  await expandRoomSettings(page);
  const marquee = await box(page.locator(".marquee"));
  const details = await box(page.locator("details.panel--disclosure"));
  expect(Math.abs(marquee.x - details.x)).toBeLessThanOrEqual(1);
  expect(details.y).toBeGreaterThanOrEqual(marquee.y + marquee.height);
  const editor = page.getByRole("form", { name: "Upcoming room details" });
  await expectStartsField(editor, /This time is a label; the room opens when you choose Open now/);
  const name = await box(editor.getByLabel("Room name"));
  const starts = await box(editor.getByLabel("Starts (optional)", { exact: true }));
  expect(Math.abs(name.x - starts.x)).toBeLessThanOrEqual(1);
  expect(starts.y).toBeGreaterThanOrEqual(name.y + name.height);
  expect(name.x + name.width).toBeLessThanOrEqual(details.x + details.width);
  expect(starts.x + starts.width).toBeLessThanOrEqual(details.x + details.width);
  await chooserGeometry(page);
  await noPhoneOverflow(page);
}

/** K3's moderation chooser, measured at 390 because `design/README.md` states
 *  an invariant about it and a stated invariant with no test is a comment.
 * Each option is a flex row of a fixed 16px mark beside a
 *  column that wraps. The mark carries `flex: none`; without it the mark is an
 *  empty span whose min-content is zero, so the option with the longest hint
 *  would squeeze it away and the ladder would lose the only thing saying which
 *  rung is picked. No DOM assertion can see that — `aria-pressed` stays
 *  correct while the dot is gone. Read in one `page.evaluate` and polled, so a
 *  row still settling cannot report a rect from two layouts
 *  (`2026-09-16`). Checked against the bug it exists for: with
 *  `flex: none` removed from `.choice__mark` this reads **13**, not 16. */
async function chooserGeometry(page: Page) {
  await expect.poll(async () => page.evaluate(() => {
    const group = document.querySelector('[aria-label="Moderation mode"]');
    if (!group) return null;
    return [...group.querySelectorAll(".choice__pick")].map((pick) => ({
      mark: Math.round((pick.querySelector(".choice__mark") as HTMLElement).getBoundingClientRect().width),
      overflow: pick.scrollWidth - pick.clientWidth,
    }));
  })).toEqual([
    { mark: 16, overflow: 0 },
    { mark: 16, overflow: 0 },
    { mark: 16, overflow: 0 },
  ]);
}

test("room creation keeps both choices and follows Starts for the primary action and Enter", async ({ browser }) => {
  test.setTimeout(180_000);
  const workspaceId = await workspaceFor(seed.hostB);
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, timezoneId: "Europe/Warsaw" });
  try {
    const page = await context.newPage();
    await signInAsHost(page, seed.hostB.email);
    await openNewRoom(page);
    const form = page.getByRole("form", { name: "New room", exact: true });
    const scenarios = [
      { starts: "", action: "Open now", enter: true, status: "open" },
      { starts: "2026-09-23T18:00", action: "Save as upcoming", enter: true, status: "prepared" },
      { starts: "", action: "Save as upcoming", enter: false, status: "prepared" },
      { starts: "2026-09-23T18:00", action: "Open now", enter: false, status: "open" },
    ];
    for (const scenario of scenarios) {
      await page.goto("/rooms");
      await openNewRoom(page);
      const name = `Creation choice ${randomUUID().slice(0, 8)}`;
      const roomName = form.getByLabel("Room name");
      await roomName.fill(name);
      await form.getByLabel("Starts (optional)", { exact: true }).fill(scenario.starts);
      const labels = scenario.starts ? ["Save as upcoming", "Open now"] : ["Open now", "Save as upcoming"];
      const buttons = form.locator('button[type="submit"]');
      await expect(buttons).toHaveText(labels);
      await expect(buttons.nth(0)).toHaveClass(/btn--primary/);
      await expect(buttons.nth(1)).toHaveClass(/btn--ghost/);
      await expect(buttons.nth(0)).toBeEnabled();
      await expect(buttons.nth(1)).toBeEnabled();
      // Measure the two long labels together at phone width. A wrapped action
      // row is fine; clipped labels or overlapping targets are not.
      await expect.poll(() => buttons.evaluateAll(elements => {
        const rects = elements.map(element => {
          const rect = element.getBoundingClientRect();
          return { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom, width: rect.width, height: rect.height,
            unclipped: element.scrollWidth <= element.clientWidth };
        });
        const [first, second] = rects;
        return rects.length === 2 && rects.every(rect => rect.left >= 0 && rect.right <= 390 && rect.width >= 44 && rect.height >= 44 && rect.unclipped)
          && (second.left >= first.right || second.top >= first.bottom)
          && document.documentElement.scrollWidth === document.documentElement.clientWidth;
      })).toBe(true);
      const response = written(page);
      if (scenario.enter) await roomName.press("Enter");
      else await form.getByRole("button", { name: scenario.action, exact: true }).click();
      expect((await response).status()).toBe(200);
      // A created room closes the dialog and hands focus back to its trigger;
      // until `2026-11-07` the form stayed open above the list (owner).
      await expect(form).toBeHidden();
      await expect(page.getByRole("button", { name: "New room", exact: true })).toBeFocused();
      // The closed dialog's form has no role to find it by; the draft is reset.
      await expect(page.locator("#open-room").getByLabel("Room name")).toHaveValue("");
      const rows = await select("rooms", `workspace_id=eq.${workspaceId}&name=eq.${encodeURIComponent(name)}&select=id,status,starts_at,starts_tz,participant_cap,opened_at`);
      expect(rows).toHaveLength(1);
      const room = rows[0];
      ownedRooms.push(String(room.id));
      expect(room.status).toBe(scenario.status);
      expect(room.starts_tz).toBe(scenario.status === "prepared" && scenario.starts ? "Europe/Warsaw" : null);
      expect(room.starts_at && new Date(String(room.starts_at)).toISOString()).toBe(
        scenario.status === "prepared" && scenario.starts ? "2026-09-23T16:00:00.000Z" : null,
      );
      // What separates the two actions in the database is `opened_at`, not the
      // cap: `rooms.participant_cap` is `not null default 100`, so a prepared
      // room carries the column default and `open_prepared_room` overwrites it
      // with the session's verified allowance at the first opening
      // (`20260916111648_prepared_rooms.sql:59,83`). On the free plan those two
      // numbers are both 100, so a cap assertion here proves nothing about which
      // RPC ran. `opened_at` does, and the schema agrees: there is a CHECK
      // constraint reading `(status='prepared') = (opened_at is null)`.
      expect(room.participant_cap).toBe(100);
      expect(room.opened_at === null).toBe(scenario.status === "prepared");
      // Release this test's open slot before the next real creation.
      await remove("rooms", `id=eq.${room.id}`);
    }
  } finally { await context.close(); }
});

test("prepare retries once at the open quota, then edit, open and delete from the room surfaces", async ({ browser }) => {
  test.setTimeout(240_000);
  const workspaceId = await workspaceFor(seed.hostB);
  const suffix = randomUUID().slice(0, 8);
  const live = await fixture(workspaceId, "open", `Already live ${suffix}`);
  const past = await fixture(workspaceId, "closed", `Previous session ${suffix}`);
  const [participant] = await rpc("join_room", { p_room_id: live.id, p_token_hash: randomUUID().replaceAll("-", "").repeat(2) });
  await rpc("ask_question", { p_room_id: live.id, p_participant_id: participant.id, p_body: "A question waiting in the live room." });
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, timezoneId: "Europe/Warsaw" });
  try {
    const page = await context.newPage();
    await signInAsHost(page, seed.hostB.email);
    await openNewRoom(page);
    const form = page.locator("#open-room");
    await expect(form.getByRole("button", { name: "Open now", exact: true })).toBeDisabled();
    const refused = form.getByRole("button", { name: "Open now", exact: true });
    // 2026-09-16: this pinned the amber fill on a button the line above had just
    // asserted was disabled — the defect written down as the expectation. At the
    // open-room quota Open now must look refused, because the sentence beside it
    // already says it is. Since `2026-11-07` (design review) the action that
    // still works leads instead: Save as upcoming is the primary and Enter's
    // target, and Open now follows as a disabled ghost with its reason beside
    // it. Its inset line is the only thing separating it from the form — read it
    // here, or a future token change can dissolve the button and leave this green.
    expect(await refused.evaluate((button) => {
      const style = getComputedStyle(button);
      return { background: style.backgroundColor, color: style.color, ring: style.boxShadow };
    })).toEqual({
      background: "rgba(0, 0, 0, 0)",
      color: "rgb(99, 93, 116)",
      ring: "rgba(241, 238, 246, 0.1) 0px 0px 0px 1px inset",
    });
    expect((await box(refused)).height).toBeGreaterThanOrEqual(44);
    await expect(refused).toHaveAccessibleDescription(/^Close the open room first/);
    const available = form.getByRole("button", { name: "Save as upcoming", exact: true });
    await expect(available).toBeEnabled();
    expect(await available.evaluate(button => getComputedStyle(button).backgroundColor)).toBe("rgb(255, 179, 56)");
    await expect(form.locator('button[type="submit"]').first()).toHaveText("Save as upcoming");
    // The form's resting state, which is AI since `2026-09-21`: a host who
    // wants no protection, or wants to do the work themselves, says so.
    await expect(form.getByRole("group", { name: "Moderation mode", exact: true })
      .getByRole("button", { name: /^AI moderation/ })).toHaveAttribute("aria-pressed", "true");
    // Nothing is approved yet, so the visible count is 0 — `room_stats` counts
    // into `question_count` only what a participant can see, and the pending
    // one is the moderator's queue instead (`20260903154758_phase2…`).
    await expect(row(page, live.name).locator(".table__stat-value").first()).toHaveText("0");
    await expect(row(page, live.name).locator(".table__stat--waiting .table__stat-value")).toHaveText("1");
    await expect(row(page, live.name)).toContainText("1 participant");
    const name = `Prepared retry ${suffix}`;
    await form.getByLabel("Room name").fill(name);
    await form.getByLabel("Starts (optional)", { exact: true }).fill("2026-09-23T18:00");

    const requestBodies: string[] = [];
    let confirmCommit!: () => void;
    let failCommit!: (reason: unknown) => void;
    const committed = new Promise<void>((resolve, reject) => { confirmCommit = resolve; failCommit = reject; });
    await page.route("**/rooms", async (route) => {
      const request = route.request();
      if (request.method() !== "POST" || !request.headers()["next-action"]) return route.continue();
      requestBodies.push(request.postData() ?? "");
      if (requestBodies.length !== 1) return route.continue();
      try {
        const response = await route.fetch();
        expect(response.status()).toBe(200);
        await response.body();
        confirmCommit();
      } catch (cause) {
        failCommit(cause);
      }
      await route.abort("failed");
    });
    await form.getByRole("button", { name: "Save as upcoming", exact: true }).click();
    await committed;
    await expect(form.getByText("Couldn’t confirm that change. Wait a minute, then retry the same action.")).toBeVisible();
    await expect(form.getByLabel("Room name")).toHaveValue(name);
    await form.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(page.getByRole("button", { name: "New room", exact: true })).toBeFocused();
    await openNewRoom(page);
    await expect(form.getByLabel("Room name")).toHaveValue(name);
    const firstRows = await select("rooms", `workspace_id=eq.${workspaceId}&name=eq.${encodeURIComponent(name)}&select=id,code,request_id,status`);
    expect(firstRows).toHaveLength(1);
    const prepared = firstRows[0];
    ownedRooms.push(String(prepared.id));
    expect(prepared.status).toBe("prepared");
    expect(prepared.request_id).toMatch(/^[0-9a-f-]{36}$/);

    // Nothing is edited between attempts: the browser must reuse its request
    // id and the creation payload, even if polling discovers the committed row.
    await clickAndWrite(page, form.getByRole("button", { name: "Save as upcoming", exact: true }));
    await expect(form.getByLabel("Room name")).toHaveValue("");
    await page.unroute("**/rooms");
    expect(requestBodies).toHaveLength(2);
    for (const body of requestBodies) expect(body).toContain(String(prepared.request_id));
    const retryRows = await select("rooms", `workspace_id=eq.${workspaceId}&name=eq.${encodeURIComponent(name)}&select=id,request_id,starts_at,starts_tz,moderated`);
    expect(retryRows).toHaveLength(1);
    expect(retryRows[0]).toMatchObject({ id: prepared.id, request_id: prepared.request_id, starts_tz: "Europe/Warsaw", moderated: true });
    expect(new Date(String(retryRows[0].starts_at)).toISOString()).toBe("2026-09-23T16:00:00.000Z");
    await expect(group(page, "Upcoming").locator(".panel__head .panel__count")).toHaveText("1");
    await expect(group(page, "Live").locator(".panel__head .panel__count")).toHaveText("1");
    await expect(group(page, "Past").locator(".panel__head .panel__count")).toHaveText("1");
    await expect(row(page, name)).toContainText("Sep 23, 18:00 · Europe/Warsaw");
    await expect(row(page, name)).not.toContainText("Opens");
    await expect(page.locator(".marquee, .qr, .meter, .room-description")).toHaveCount(0);

    await page.setViewportSize({ width: 390, height: 844 });
    await dashboardGeometry(page);
    for (const roomName of [live.name, name, past.name]) {
      const currentRow = row(page, roomName);
      await currentRow.getByRole("button", { name: "More actions", exact: true }).click();
      await menuGeometry(page, currentRow);
      await expect(page).toHaveURL(/\/rooms$/);
      await currentRow.getByRole("button", { name: "More actions", exact: true }).click();
    }

    await row(page, name).locator(".table__link").click();
    await expect(page).toHaveURL(new RegExp(`/rooms/${prepared.code}$`));
    await expect(page.locator(".panel__head .chip")).toHaveText("Upcoming");
    await expect(page.locator(".meters, .qrow")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Close room", exact: true })).toHaveCount(0);
    await expect(page.locator(".qr")).toHaveCount(0);
    await preparedGeometry(page);
    await page.getByRole("button", { name: "Show QR", exact: true }).click();
    await expect(page.locator(".qr__code svg")).toBeVisible();
    await preparedGeometry(page);

    const editor = page.getByRole("form", { name: "Upcoming room details" });
    const editedName = `Edited workshop ${suffix}`;
    await editor.getByLabel("Room name").fill(editedName);
    await editor.getByLabel("Starts (optional)", { exact: true }).fill("2026-10-25T02:30");
    await clickAndWrite(page, editor.getByRole("button", { name: "Save details", exact: true }));
    await expect(page.locator(".page__title")).toHaveText(editedName);
    await expect(page.getByRole("heading", { name: "Starts Oct 25, 02:30 · Europe/Warsaw", exact: true })).toBeVisible();
    // K2 made this a three-valued chooser, so the gesture is picking a mode
    // rather than flipping a switch, and the state afterwards is which choice
    // is pressed. Scoped to the chooser's own group throughout.
    const modes = page.getByRole("group", { name: "Moderation mode", exact: true });
    await clickAndWrite(page, modes.getByRole("button", { name: "No moderation", exact: true }));
    const moderationConfirmation = page.getByRole("dialog", { name: "Confirm moderation change", exact: true });
    await expect(moderationConfirmation).toContainText("0 waiting questions will become visible to everyone");
    await expect(moderationConfirmation.getByRole("button", { name: "Cancel", exact: true })).toBeFocused();
    await clickAndWrite(page, moderationConfirmation.getByRole("button", { name: "Use no moderation", exact: true }));
    await expect(modes.getByRole("button", { name: "No moderation", exact: true })).toHaveAttribute("aria-pressed", "true");
    const note = "HOST-ONLY-PREPARED-NOTE: bring the workshop outline.";
    await page.getByRole("button", { name: "Add a description", exact: true }).click();
    await page.getByLabel("Room description", { exact: true }).fill(note);
    await clickAndWrite(page, page.locator(".room-description").getByRole("button", { name: "Save", exact: true }));
    await page.reload();
    await expandRoomSettings(page);
    await expect(page.locator(".room-description")).toContainText(note);
    await expect(editor.getByLabel("Room name")).toHaveValue(editedName);
    await expect(editor.getByLabel("Starts (optional)", { exact: true })).toHaveValue("2026-10-25T02:30");
    await expect(modes.getByRole("button", { name: "No moderation", exact: true })).toHaveAttribute("aria-pressed", "true");
    // Both columns, because K2 left `moderated` a projection of `moderation`
    // for the pre-K2 code still deployed, and the two have now disagreed twice:
    // once in `reset_demo_room`, which wrote only the projection and let the
    // demo room approve every question while reporting itself moderated.
    const [edited] = await select("rooms", `id=eq.${prepared.id}&select=name,moderated,moderation,starts_at,starts_tz,description`);
    expect(edited).toMatchObject({ name: editedName, moderated: false, moderation: "none", starts_tz: "Europe/Warsaw", description: note });
    expect(new Date(String(edited.starts_at)).toISOString()).toBe("2026-10-25T00:30:00.000Z");

    const consoleOpen = page.getByRole("button", { name: "Open now", exact: true });
    await expect(consoleOpen).toBeEnabled();
    expect(await consoleOpen.evaluate((button) => {
      const style = getComputedStyle(button);
      return { background: style.backgroundColor, color: style.color };
    })).toEqual({ background: "rgb(255, 179, 56)", color: "rgb(26, 18, 0)" });
    await clickAndWrite(page, consoleOpen);
    await expect(page.getByText("You already have a room open — close it first. Free is one room at a time.", { exact: true })).toBeVisible();
    await expect(page.locator(".panel__head .chip")).toHaveText("Upcoming");
    await page.getByRole("link", { name: "All rooms", exact: true }).click();
    const liveRow = row(page, live.name);
    await liveRow.getByRole("button", { name: "More actions", exact: true }).click();
    await liveRow.getByRole("button", { name: "Close room", exact: true }).click();
    await clickAndWrite(page, liveRow.getByRole("dialog", { name: "Close room", exact: true }).getByRole("button", { name: "Close room", exact: true }));
    await expect(group(page, "Past").getByText(live.name, { exact: true })).toBeVisible();
    await row(page, editedName).locator(".table__link").click();
    await expect(page).toHaveURL(new RegExp(`/rooms/${prepared.code}$`));
    await clickAndWrite(page, page.getByRole("button", { name: "Open now", exact: true }));
    await expect(page.getByText("Live", { exact: true })).toBeVisible();
    await expect(page.getByRole("form", { name: "Upcoming room details" })).toHaveCount(0);
    const [opened] = await select("rooms", `id=eq.${prepared.id}&select=status,opened_at,participant_cap`);
    expect(opened.status).toBe("open");
    expect(opened.opened_at).not.toBeNull();
    expect(opened.participant_cap).toBe(100);
    await page.getByRole("link", { name: "All rooms", exact: true }).click();
    await expect(group(page, "Live").getByText(editedName, { exact: true })).toBeVisible();
    await expect(group(page, "Upcoming").locator(".table__row")).toHaveCount(0);

    await openNewRoom(page);
    const disposableName = `Delete me ${suffix}`;
    await form.getByLabel("Room name").fill(disposableName);
    await clickAndWrite(page, form.getByRole("button", { name: "Save as upcoming", exact: true }));
    await expect(row(page, disposableName)).toBeVisible();
    const [disposable] = await select("rooms", `workspace_id=eq.${workspaceId}&name=eq.${encodeURIComponent(disposableName)}&select=id,code`);
    ownedRooms.push(String(disposable.id));
    await row(page, disposableName).locator(".table__link").click();
    await expect(page).toHaveURL(new RegExp(`/rooms/${disposable.code}$`));
    await page.getByRole("button", { name: "More actions", exact: true }).click();
    await page.getByRole("button", { name: "Delete room", exact: true }).click();
    const confirmation = page.getByRole("dialog", { name: "Delete upcoming room", exact: true });
    await expect(confirmation).toContainText("Its draft surveys go with it.");
    await expect(confirmation.getByRole("button", { name: "Cancel", exact: true })).toBeFocused();
    await noPhoneOverflow(page);
    await confirmation.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(page.getByRole("button", { name: "More actions", exact: true })).toBeFocused();
    expect(await select("rooms", `id=eq.${disposable.id}&select=id,status`)).toEqual([{ id: disposable.id, status: "prepared" }]);
    await page.getByRole("button", { name: "More actions", exact: true }).click();
    await page.getByRole("button", { name: "Delete room", exact: true }).click();
    await clickAndWrite(page, confirmation.getByRole("button", { name: "Delete", exact: true }));
    await expect(page).toHaveURL(/\/rooms$/);
    await expect(row(page, disposableName)).toHaveCount(0);
    expect(await select("rooms", `id=eq.${disposable.id}&select=id`)).toEqual([]);
    expect((await page.request.get(`/r/${disposable.code}`)).status()).toBe(404);
    expect((await page.request.get(`/rooms/${disposable.code}`)).status()).toBe(404);
  } finally {
    await context.close();
  }
});

test("a moderator sees only projector row actions and cannot read another workspace's prepared console", async ({ browser }) => {
  test.setTimeout(180_000);
  const a = await workspaceFor(seed.hostA), b = await workspaceFor(seed.hostB);
  const suffix = randomUUID().slice(0, 8);
  const live = await fixture(a, "open", `Moderator live ${suffix}`);
  const prepared = await fixture(a, "prepared", `Moderator prepared ${suffix}`);
  const past = await fixture(a, "closed", `Moderator past ${suffix}`);
  const foreign = await fixture(b, "prepared", `Other workspace prepared ${suffix}`);
  await update("rooms", `id=eq.${prepared.id}`, { description: "Read-only prepared host notes." });
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  try {
    const page = await context.newPage();
    await signInAsHost(page, seed.moderator.email);
    await expect(page.locator("#open-room")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Settings", exact: true })).toHaveCount(0);
    await expect(page.getByText(foreign.name, { exact: true })).toHaveCount(0);
    await dashboardGeometry(page);
    for (const room of [live, prepared, past]) {
      const currentRow = row(page, room.name);
      await currentRow.getByRole("button", { name: "More actions", exact: true }).click();
      const menu = currentRow.getByRole("group", { name: "More actions", exact: true });
      await expect(menu.getByRole("link")).toHaveCount(1);
      await expect(menu.getByRole("link", { name: "Open projector", exact: true })).toHaveAttribute("href", `/r/${room.code}/projector`);
      await expect(menu.getByRole("button")).toHaveCount(0);
      await menuGeometry(page, currentRow);
      await currentRow.getByRole("button", { name: "More actions", exact: true }).click();
    }
    await row(page, prepared.name).locator(".table__link").click();
    // Wait for the destination, not the pixels: until the
    // navigation commits, `.panel__head .chip` still matches the dashboard's
    // three group counts, and a strict-mode violation there is not retried.
    await expect(page).toHaveURL(new RegExp(`/rooms/${prepared.code}$`));
    await expect(page.locator(".panel__head .chip")).toHaveText("Upcoming");
    await expandRoomSettings(page);
    await expect(page.getByText("Read-only prepared host notes.", { exact: true })).toBeVisible();
    await expect(page.getByRole("form", { name: "Upcoming room details" })).toHaveCount(0);
    for (const name of ["Open now", "More actions", "Close room", "Edit description", "Add a description"]) {
      await expect(page.getByRole("button", { name, exact: true })).toHaveCount(0);
    }
    await expect(page.getByRole("link", { name: "Export Q&A", exact: true })).toHaveCount(0);
    await expect(page.getByRole("link", { name: "Open projector", exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Show QR", exact: true }).click();
    await expect(page.locator(".qr__code svg")).toBeVisible();
    await noPhoneOverflow(page);

    const denied = await page.goto(`/rooms/${foreign.code}`);
    expect(denied?.status()).toBe(404);
    await expect(page.getByText("This room isn’t open.", { exact: true })).toBeVisible();
    await expect(page.getByText(foreign.name, { exact: true })).toHaveCount(0);
    const missing = await page.goto("/rooms/ZZZZZZ");
    expect(missing?.status()).toBe(404);
    await expect(page.getByText("This room isn’t open.", { exact: true })).toBeVisible();
  } finally {
    await context.close();
  }
});
