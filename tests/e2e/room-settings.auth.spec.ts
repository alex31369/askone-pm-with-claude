import { expandRoomSettings, showConsoleSection } from "./support/host-disclosures";
import { moderationSummary } from "@/lib/moderation-copy";
import { randomUUID } from "node:crypto";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { openOrganizationProfile, readAuthSeed, signInAsHost } from "./support/host";
import { insert, remove, rpc, select } from "./support/seeded";
import { expectDialogGeometry } from "./support/overlay";
import { expectDetailNavigation } from "./support/e3-controls";

// Real Clerk sessions, Next actions, polling and applied development SQL.
// Fixtures seed questions; no email delivery or transaction-lock scheduling.
const seed = readAuthSeed();
const ownedRooms: string[] = [];
const ownedWorkspaces: string[] = [];
async function fixture() {
  const existing = await select("workspaces", `clerk_org_id=eq.${seed.hostA.orgId}&select=id`);
  let workspace = existing[0];
  if (!workspace) {
    [workspace] = await insert("workspaces", { kind: "organization", clerk_org_id: seed.hostA.orgId });
    ownedWorkspaces.push(String(workspace.id));
  }
  const code = `T${randomUUID().replaceAll("-", "").slice(0, 5).toUpperCase()}`;
  const [room] = await rpc("open_room", {
    p_workspace_id: workspace.id, p_code: code, p_name: "Room settings test", p_participant_cap: 100,
    p_open_limit: 99, p_moderated: true, p_request_id: randomUUID(),
  });
  ownedRooms.push(String(room.id));
  const [participant] = await rpc("join_room", { p_room_id: room.id, p_token_hash: randomUUID().replaceAll("-", "").repeat(2) });
  return { id: String(room.id), code, participantId: String(participant.id) };
}
test.afterEach(async () => {
  for (const id of ownedRooms.splice(0)) await remove("rooms", `id=eq.${id}`);
  for (const id of ownedWorkspaces.splice(0)) await remove("workspaces", `id=eq.${id}`);
});
async function clickAndWrite(page: Page, button: Locator) {
  const response = page.waitForResponse(r => r.request().method() === "POST" && !!r.request().headers()["next-action"]);
  await button.click();
  expect((await response).status()).toBe(200);
}
const confirmation = (page: Page) => page.getByRole("dialog", { name: "Confirm moderation change", exact: true });
async function ask(room: { id: string; participantId: string }, body: string) {
  const [question] = await rpc("ask_question", { p_room_id: room.id, p_participant_id: room.participantId,
    p_body: body, p_request_id: randomUUID() });
  return question;
}
async function questionState(id: unknown) {
  const [question] = await select("questions", `id=eq.${id}&select=status`);
  return question.status;
}

test("host edits open/closed names and confirms the current waiting set before disabling moderation", async ({ browser }) => {
  test.setTimeout(240_000);
  const room = await fixture();
  const first = await ask(room, "First waiting question");
  const second = await ask(room, "Second waiting question");
  const host = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const publicContext = await browser.newContext({ viewport: { width: 390, height: 844 } });
  try {
    const page = await host.newPage();
    const audience = await publicContext.newPage();
    const projector = await publicContext.newPage();
    await signInAsHost(page, seed.hostA.email);
    await page.goto(`/rooms/${room.code}`);
    await expectDetailNavigation(page);
    await page.getByRole("link", { name: "AskOne", exact: true }).click();
    await expect(page).toHaveURL(/\/rooms$/);
    await page.goto(`/rooms/${room.code}`);
    await audience.goto(`/r/${room.code}`);
    await projector.goto(`/r/${room.code}/projector`);
    await expandRoomSettings(page);
    const name = "<script>Room name stays text</script>";
    const nameForm = page.getByRole("form", { name: "Edit room name", exact: true });
    const pencil = page.getByRole("button", { name: "Edit room name", exact: true });
    await expect(nameForm).toHaveCount(0);
    await pencil.click();
    await expect(nameForm.getByRole("textbox", { name: "Room name", exact: true })).toBeFocused();
    await nameForm.getByRole("textbox", { name: "Room name", exact: true }).fill("Discard this draft");
    await nameForm.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(nameForm).toHaveCount(0);
    await expect(pencil).toBeFocused();
    await expect(page.locator(".page__title")).toHaveText("Room settings test");
    await pencil.click();
    await expect(nameForm.getByRole("textbox", { name: "Room name", exact: true })).toHaveValue("Room settings test");
    await nameForm.getByLabel("Room name", { exact: true }).fill(name);
    await clickAndWrite(page, nameForm.getByRole("button", { name: "Save", exact: true }));
    await expect(page.locator(".page__title")).toHaveText(name);
    await expect(nameForm).toHaveCount(0);
    await expect(pencil).toBeFocused();
    await audience.bringToFront();
    await expect(audience.locator(".roomhead__name")).toHaveText(name);
    await projector.bringToFront();
    await expect(projector.locator(".projector__title")).toHaveText(name);
    await page.bringToFront();
    await expect(page.getByLabel("Starts (optional)", { exact: true })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Delete room", exact: true })).toHaveCount(0);

    // K2 turned the switch into a three-valued chooser: the gesture is picking a
    // mode, the confirmation names the mode being moved to, and the state
    // afterwards is which choice is pressed. Scoped to the chooser's own group,
    // because "None" is a word another chooser will want one day.
    const modes = page.getByRole("group", { name: "Moderation mode", exact: true });
    const none = modes.getByRole("button", { name: "No moderation", exact: true });
    const manual = modes.getByRole("button", { name: "Human moderation", exact: true });
    await clickAndWrite(page, none);
    const confirm = confirmation(page);
    await expect(confirm).toContainText("2 waiting questions will become visible to everyone, including on the projector");
    await expect(confirm.getByRole("button", { name: "Cancel", exact: true })).toBeFocused();
    await confirm.getByRole("button", { name: "Cancel", exact: true }).click();
    expect(await questionState(first.id)).toBe("pending");
    await expect(none).toBeFocused();
    await clickAndWrite(page, none);
    // Replace one waiting item with another: the count remains two, so only
    // a pending-ID change token can refuse this now-stale confirmation.
    await rpc("set_question_status", { p_room_id: room.id, p_question_id: first.id, p_from: ["pending"], p_to: "hidden" });
    const third = await ask(room, "Arrived after confirmation opened");
    await clickAndWrite(page, confirm.getByRole("button", { name: "Use no moderation", exact: true }));
    await expect(page.getByText("The waiting questions changed. Review the updated count and confirm again.", { exact: true })).toBeVisible();
    await expect(confirm).toContainText("2 waiting questions");
    expect(await questionState(second.id)).toBe("pending");
    expect(await questionState(third.id)).toBe("pending");
    await expect(audience.getByText("Second waiting question", { exact: true })).toHaveCount(0);

    await expectDialogGeometry(page);
    await clickAndWrite(page, confirm.getByRole("button", { name: "Use no moderation", exact: true }));
    await expect(confirm).toHaveCount(0);
    await expect(none).toHaveAttribute("aria-pressed", "true");
    await audience.bringToFront();
    await expect(audience.getByText("Second waiting question", { exact: true })).toBeVisible();
    await projector.bringToFront();
    await expect(projector.getByText("Arrived after confirmation opened", { exact: true })).toBeVisible();
    await page.bringToFront();
    expect(await questionState(first.id)).toBe("hidden");
    const immediate = await ask(room, "Immediately public after off");
    expect(immediate.status).toBe("approved");

    // On a phone the console is one section at a time (call 3): the host goes
    // from the moderation setting back to the questions.
    await showConsoleSection(page, "Questions");
    const row = page.locator(".qrow").filter({ has: page.getByText("Second waiting question", { exact: true }) });
    await row.getByRole("button", { name: "More actions", exact: true }).click();
    await clickAndWrite(page, row.getByRole("button", { name: "Send back", exact: true }));
    await expect(page.locator(".panel__head .chip").filter({ hasText: "1 waiting" })).toBeVisible();
    await page.getByRole("link", { name: "All rooms", exact: true }).click();
    await expect(page).toHaveURL(/\/rooms$/);
    const dashboardRow = page.locator(".table__row").filter({ has: page.getByText(name, { exact: true }) });
    await expect(dashboardRow).toContainText("1 waiting");
    await dashboardRow.locator(".table__link").click();
    await expect(page).toHaveURL(new RegExp(`/rooms/${room.code}$`));

    await expandRoomSettings(page);
    await clickAndWrite(page, manual);
    await expect(confirm).toContainText("Existing approved, answered, waiting and rejected questions keep their current state.");
    await clickAndWrite(page, confirm.getByRole("button", { name: "Use human moderation", exact: true }));
    expect(await questionState(immediate.id)).toBe("approved");
    expect(await questionState(first.id)).toBe("hidden");
    expect((await ask(room, "Held after turning on")).status).toBe("pending");
    await expect(audience.getByText("Held after turning on", { exact: true })).toHaveCount(0);

    // Close the fixture without invoking the optional email transport. This
    // journey verifies settings after closure, not delivery of the Q&A receipt.
    await rpc("close_room", { p_room_id: room.id, p_recipient_hash: randomUUID().replaceAll("-", "").repeat(2) });
    await page.reload();
    await expandRoomSettings(page);
    await expect(page.getByRole("button", { name: "Reopen for participants", exact: true })).toBeVisible();
    await expect(nameForm).toHaveCount(0);
    await pencil.click();
    await nameForm.getByLabel("Room name", { exact: true }).fill("Renamed after closing");
    await clickAndWrite(page, nameForm.getByRole("button", { name: "Save", exact: true }));
    await expect(page.locator(".page__title")).toHaveText("Renamed after closing");
    await audience.bringToFront();
    await expect(audience.locator(".roomhead__name")).toHaveText("Renamed after closing");
    await projector.bringToFront();
    await expect(projector.locator(".projector__title")).toHaveText("Renamed after closing");
    await page.bringToFront();
    await clickAndWrite(page, none);
    await expect(confirm).toContainText("2 waiting questions");
    await clickAndWrite(page, confirm.getByRole("button", { name: "Use no moderation", exact: true }));
    // Both columns. `moderated` is a projection of `moderation` kept for the
    // pre-K2 code still deployed, and the two have already disagreed once in
    // `reset_demo_room` — which wrote the projection alone and let the landing
    // page's demo room approve every question while reporting itself moderated.
    expect((await select("rooms", `id=eq.${room.id}&select=status,moderated,moderation`))[0])
      .toEqual({ status: "closed", moderated: false, moderation: "none" });
    await audience.bringToFront();
    await expect(audience.getByText("Held after turning on", { exact: true })).toBeVisible();
    await expect(audience.getByRole("textbox", { name: "Ask a question", exact: true })).toBeDisabled();
    for (const palette of ["dark", "light"] as const) {
      await page.context().addCookies([{ name: "askone-theme", value: palette, url: new URL(page.url()).origin }]);
      await page.goto("/rooms");
      await openOrganizationProfile(page, "Organization logo");
      await expect(page.getByRole("heading", { name: "Organization logo", exact: true })).toBeVisible();
      for (const width of [360, 390, 768, 1280, 1920, 3840]) {
        await page.setViewportSize({ width, height: 900 });
        await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
      }
      await page.locator(".cl-modalCloseButton").click();
    }
    const retired = await page.request.get("/rooms/settings", { maxRedirects: 0 });
    expect(retired.status()).toBe(308);
    expect(new URL(retired.headers().location, page.url()).pathname).toBe("/rooms");
  } finally { await host.close(); await publicContext.close(); }
});

test("moderators see the setting but cannot edit room names or moderation in any lifecycle", async ({ browser }) => {
  test.setTimeout(180_000);
  const room = await fixture();
  const context = await browser.newContext();
  try {
    const page = await context.newPage();
    await signInAsHost(page, seed.moderator.email);
    await page.goto(`/rooms/${room.code}`);
    for (const status of ["open", "closed"] as const) {
      if (status === "closed") {
        await rpc("close_room", { p_room_id: room.id, p_recipient_hash: randomUUID().replaceAll("-", "").repeat(2) });
        await page.reload();
      }
      await expandRoomSettings(page);
      // The fixture opens with `p_moderated: true`, which the SQL coalesces to
      // `manual`, so this is the sentence a moderator reads where an admin
      // would get the chooser. It is taken from the copy module rather than
      // written out, because K3 reworded it and this pin — prose, not a
      // control name — survived a rename sweep that searched for control
      // names. Do not delete this line if it fails: the
      // assertion below depends on it.
      await expect(page.getByText(moderationSummary("manual"), { exact: true })).toBeVisible();
      await expect(page.locator(".page__title")).toHaveText("Room settings test");
      await expect(page.getByRole("textbox", { name: "Room name", exact: true })).toHaveCount(0);
      await expect(page.getByRole("button", { name: "Edit room name", exact: true })).toHaveCount(0);
      // The chooser itself, not a button name. K2 renamed every control in it,
      // and a regex that matches nothing passes whether the control is absent
      // or merely renamed — which is how this line would have gone on reporting
      // a permission it had stopped checking. The sentence above proves the
      // panel is rendered, so this absence is about `room:manage` and not about
      // an empty page.
      await expect(page.getByRole("group", { name: "Moderation mode", exact: true })).toHaveCount(0);
    }
    // Prepared permissions are also exercised by prepared-rooms.auth.spec.ts.
  } finally { await context.close(); }
});
