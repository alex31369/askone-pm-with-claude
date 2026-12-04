import { OUTSIDE_ZOOM, SELECTED_TO_COPY, ZOOM_KEEP_ACTION } from "../../src/lib/zoom-policy";
import { devices, expect, test } from "@playwright/test";
import { encryptZoomContext } from "../support/zoom-context";
import { BASE_URL } from "./support/server";
import { remove, rpc, select } from "./support/seeded";
import { zoomActor, zoomHome, zoomTestActor } from "./support/zoom";

// Real Next/SQL, encrypted contexts and Chromium's partitioned host/visitor
// cookies. Simulated Zoom parent without the native SDK; deterministic AI vendor.
// Sharing native Zoom UI is covered by the existing bridge contract, not here.
test.use({ launchOptions: { args: ["--disable-features=LocalNetworkAccessChecks"] } });
const written = (page: import("@playwright/test").Page) => page.waitForResponse(r =>
  r.request().method() === "POST" && new URL(r.url()).pathname === "/embed/zoom");

test("anonymous Zoom starts, reloads, reviews, warns, presents, closes, and keeps from a later meeting", async ({ browser, context, page }) => {
  const actor = zoomActor(), attendee = zoomActor();
  const phoneContext = await browser.newContext({ ...devices["Pixel 7"] });
  const attendeeContext = await browser.newContext({ ...devices["Pixel 7"] });
  try {
    const frame = await zoomHome(context, page, actor.uid);
    await expect(frame.getByRole("button", { name: "Start Q&A", exact: true })).toBeVisible();
    await expect(frame.getByText(/No account needed/)).toBeVisible();
    expect(await frame.locator("html").evaluate(() => document.documentElement.scrollWidth === document.documentElement.clientWidth)).toBe(true);
    await expect(frame.getByRole("link", { name: "Privacy Policy", exact: true })).toHaveAttribute("target", "_blank");
    const started = written(page);
    await frame.getByRole("button", { name: "Start Q&A", exact: true }).click();
    expect((await started).status()).toBe(200);
    await expect(frame.locator(".marquee__cell")).toHaveCount(6);
    const code = (await frame.locator(".marquee__cell").allTextContents()).join("");
    const [room] = await select("rooms", `code=eq.${code}`);
    expect(room).toMatchObject({ moderation: "ai", participant_cap: 100, ai_question_allowance: 1000 });
    // The join link under the code, as text: Zoom's webview opens no link
    // (owner, 2026-10-06). Read as rendered, and used, rather than as markup.
    const host = BASE_URL.replace(/^https?:\/\//, "");
    const address = `${host}/r/${code}`;
    await expect(frame.getByRole("group", { name: "Join link", exact: true }).locator(".address")).toHaveText(address);
    await expect(frame.getByRole("link", { name: /audience link/ })).toHaveCount(0);
    // A cross-origin frame with no clipboard grant refuses the write, as
    // Zoom's webview may: the address is selected instead, never a dead button.
    await frame.getByRole("button", { name: "Copy join link", exact: true }).click();
    await expect(frame.getByText(SELECTED_TO_COPY)).toBeVisible();
    expect(await frame.locator("body").evaluate(() => window.getSelection()?.toString())).toBe(address);
    // This harness has no meeting SDK, which is also what an old Zoom client
    // looks like: the wall is offered as its address to copy, never a link
    // (owner, 2026-10-06), and so are Privacy and Terms in the footer.
    await expect(frame.getByRole("group", { name: "Projector link", exact: true }).locator(".address")).toHaveText(`${address}/projector`);
    await expect(frame.locator('a[href$="/projector"]')).toHaveCount(0);
    await expect(frame.getByText(`Privacy: ${host}/privacy`, { exact: true })).toBeVisible();
    await expect(frame.locator('a[href="/privacy"], a[href="/terms"]')).toHaveCount(0);
    const hostCookie = (await context.cookies()).find(c => c.name === "askone_zoom_host");
    expect(hostCookie && { path: hostCookie.path, secure: hostCookie.secure, httpOnly: hostCookie.httpOnly,
      sameSite: hostCookie.sameSite, partitionKey: hostCookie.partitionKey }).toEqual({
      path: "/embed/zoom", secure: true, httpOnly: true, sameSite: "None", partitionKey: "https://zoom.us",
    });
    const phone = await phoneContext.newPage();
    await phone.goto(`${BASE_URL}/r/${code}`);
    await phone.getByLabel("Ask a question", { exact: true }).fill("?");
    const asked = phone.waitForResponse(r => r.url().endsWith("/participate") && r.request().method() === "POST");
    await phone.getByRole("button", { name: "Ask", exact: true }).click(); expect((await asked).status()).toBe(200);
    const approved = written(page);
    await frame.getByRole("button", { name: "Approve: ?", exact: true }).click(); expect((await approved).status()).toBe(200);
    await expect(frame.getByText("No questions are waiting.", { exact: false })).toBeVisible();
    expect((await select("questions", `room_id=eq.${room.id}`))[0].status).toBe("approved");
    const hiddenBody = "A private held follow-up";
    await phone.getByLabel("Ask a question", { exact: true }).fill(hiddenBody);
    const second = phone.waitForResponse(r => r.url().endsWith("/participate") && r.request().method() === "POST");
    await phone.getByRole("button", { name: "Ask", exact: true }).click(); expect((await second).status()).toBe(200);
    await expect(frame.getByRole("button", { name: `Hide: ${hiddenBody}`, exact: true })).toBeVisible();

    const attendeePage = await attendeeContext.newPage();
    const audience = await zoomHome(attendeeContext, attendeePage, attendee.uid, `?code=${code}`);
    await expect(audience.getByLabel("Ask a question", { exact: true })).toBeVisible();
    for (const name of ["Close room", ZOOM_KEEP_ACTION, "Start Q&A"]) {
      await expect(audience.getByRole("button", { name, exact: true })).toHaveCount(0);
    }
    await expect(audience.getByRole("button", { name: /^Approve:|^Hide:/ })).toHaveCount(0);
    await expect(audience.getByText(hiddenBody, { exact: true })).toHaveCount(0);

    await frame.getByRole("link", { name: "Change room", exact: true }).click();
    await expect(frame.getByRole("link", { name: /^Return to Q&A/ })).toBeVisible(); // client navigation, absent header: the cookie alone
    const warned = written(page);
    await frame.getByRole("button", { name: "Start Q&A", exact: true }).click(); expect((await warned).status()).toBe(200);
    const warning = frame.getByRole("dialog", { name: "Start a new Q&A", exact: true });
    await expect(warning.getByText(/It has 2 questions/)).toBeVisible();
    await expect(warning.getByRole("button", { name: /^Keep presenting/ })).toBeFocused();
    expect((await select("rooms", `id=eq.${room.id}`))[0].status).toBe("open");
    await warning.getByRole("button", { name: /^Keep presenting/ }).click();
    await expect(frame.locator(".marquee__cell")).toHaveCount(6);
    await frame.getByRole("link", { name: "Change room", exact: true }).click();
    await frame.getByRole("button", { name: "Start Q&A", exact: true }).click();
    await expect(warning).toBeVisible();
    await warning.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(frame.getByRole("button", { name: "Start Q&A", exact: true })).toBeFocused();
    await frame.getByRole("button", { name: "Start Q&A", exact: true }).click();
    await expect(warning).toBeVisible();
    const replaced = written(page);
    await warning.getByRole("button", { name: "Close it and start a new Q&A", exact: true }).click();
    expect((await replaced).status()).toBe(200);
    await expect(frame.locator(".marquee__cell")).toHaveCount(6);
    await expect.poll(async () => {
      const value = (await frame.locator(".marquee__cell").allTextContents()).join("");
      return value.length === 6 && value !== code;
    }).toBe(true);
    const next = (await frame.locator(".marquee__cell").allTextContents()).join("");
    expect(next).not.toBe(code);
    expect((await select("rooms", `id=eq.${room.id}`))[0].status).toBe("closed");
    expect(await select("zoom_start_usage", `workspace_id=eq.${room.workspace_id}`)).toHaveLength(2);

    const child = page.frames().find(f => f.url().startsWith(BASE_URL))!;
    await child.goto(`${BASE_URL}/embed/zoom/stage?code=${code}`);
    await expect(frame.locator(".projector")).toBeVisible();
    await expect(frame.getByText(hiddenBody, { exact: true })).toHaveCount(0);
    await expect(frame.getByRole("button", { name: /^Approve:|^Hide:/ })).toHaveCount(0);
    await child.goto(`${BASE_URL}/embed/zoom?code=${next}`);
    await frame.getByRole("button", { name: "Close room", exact: true }).click();
    const closeDialog = frame.getByRole("dialog", { name: "Close this Q&A", exact: true });
    const closed = written(page);
    await closeDialog.getByRole("button", { name: "Close room", exact: true }).click(); expect((await closed).status()).toBe(200);
    await expect(frame.getByRole("button", { name: "Close room", exact: true })).toHaveCount(0);
    await expect(frame.getByRole("button", { name: ZOOM_KEEP_ACTION, exact: true })).toBeVisible();
    // The way back to the start screen replaces Change room once closed
    // (owner, 2026-10-06); it is followed below, after the theme checks.
    const startAgain = frame.getByRole("link", { name: "Start a new Q&A", exact: true });
    await expect(startAgain).toHaveAttribute("href", "/embed/zoom?choose=1");
    await expect(frame.getByRole("link", { name: "Change room", exact: true })).toHaveCount(0);
    await frame.getByRole("button", { name: "Light", exact: true }).click();
    await expect(frame.getByRole("button", { name: "Light", exact: true })).toHaveAttribute("aria-pressed", "true");
    expect((await select("rooms", `code=eq.${next}`))[0].status).toBe("closed");
    expect(await child.evaluate(() => document.documentElement.scrollWidth === document.documentElement.clientWidth)).toBe(true);
    expect(await child.locator("body").innerText()).not.toContain(actor.uid);
    expect((await context.cookies()).some(c => /clerk|__session|supabase/.test(c.name))).toBe(false);
    // Start a new Q&A lands on the start screen, inside the same meeting:
    // nothing open to return to, Start as the primary, both rooms keepable.
    await startAgain.click();
    await expect(frame.getByRole("button", { name: "Start Q&A", exact: true })).toHaveClass(/btn--primary/);
    await expect(frame.getByRole("link", { name: /^Return to/ })).toHaveCount(0);
    await expect(frame.getByText(/You have 2 rooms available to keep/)).toBeVisible();

    // A later meeting has a fresh Home context and no old browser cookie/code.
    // Both rooms are closed; the start screen must still issue for all of them.
    await context.clearCookies();
    await zoomHome(context, page, actor.uid);
    await expect(frame.getByRole("link", { name: /^Return to/ })).toHaveCount(0);
    await expect(frame.getByText(/You have 2 rooms available to keep/)).toBeVisible();
    expect(await frame.locator("html").evaluate(() => document.documentElement.scrollWidth === document.documentElement.clientWidth)).toBe(true);
    const issued = written(page);
    await frame.getByRole("button", { name: ZOOM_KEEP_ACTION, exact: true }).click();
    expect((await issued).status()).toBe(200);
    const keepPage = await openCopiedKeepLink(context, frame);
    await keepPage.waitForURL(/\/sign-up\?redirect_url=/);
    expect(new URL(keepPage.url()).searchParams.get("redirect_url")).toBe("/keep");
    expect(new URL(keepPage.url()).searchParams.has("t")).toBe(false);
    expect(await select("zoom_keep_tickets", `workspace_id=eq.${room.workspace_id}`)).toHaveLength(1);
    expect(await select("rooms", `workspace_id=eq.${room.workspace_id}`)).toHaveLength(2);
    await keepPage.close();
  } finally {
    await phoneContext.close(); await attendeeContext.close(); await actor.cleanup(); await attendee.cleanup();
  }
});

test("a valid guest context clears the former owner; another Zoom user inherits no rooms", async ({ context, page }) => {
  const a = zoomActor(), b = zoomActor();
  try {
    const frame = await zoomHome(context, page, a.uid);
    const first = written(page); await frame.getByRole("button", { name: "Start Q&A", exact: true }).click(); await first;
    await expect(frame.locator(".marquee__cell")).toHaveCount(6);
    const code = (await frame.locator(".marquee__cell").allTextContents()).join("");
    const child = page.frames().find(f => f.url().startsWith(BASE_URL))!;
    await context.setExtraHTTPHeaders({ "x-zoom-app-context": encryptZoomContext({ typ: "meeting", ts: Date.now(), exp: Date.now() + 60_000 }) });
    await child.goto(`${BASE_URL}/embed/zoom?choose=1`); await context.setExtraHTTPHeaders({});
    await expect(frame.getByRole("button", { name: "Open room", exact: true })).toBeVisible();
    await expect(frame.getByRole("button", { name: "Start Q&A", exact: true })).toHaveCount(0);
    await child.goto(`${BASE_URL}/embed/zoom?code=${code}`);
    await expect(frame.getByRole("button", { name: ZOOM_KEEP_ACTION, exact: true })).toHaveCount(0);
    await zoomHome(context, page, b.uid, "?choose=1");
    await expect(frame.getByRole("button", { name: "Start Q&A", exact: true })).toBeVisible();
    await expect(frame.getByRole("link", { name: /^Return to/ })).toHaveCount(0);
    await expect(frame.getByRole("button", { name: ZOOM_KEEP_ACTION, exact: true })).toHaveCount(0);
    await expect(frame.getByLabel("Room code or link")).toBeVisible();
    expect((await select("rooms", `code=eq.${code}`))[0].status).toBe("open");
  } finally { await a.cleanup(); await b.cleanup(); }
});

test("the ordinary-browser Zoom parameter shares one host and opens the wall and keep flow", async ({ browser, context, page }) => {
  // No encrypted context, Zoom parent, SDK double, or injected host cookie.
  // The query exercises the enabled shared identity through the real proxy.
  const actor = zoomTestActor();
  const [existingWorkspace] = await select("workspaces", `kind=eq.zoom&zoom_user_hash=eq.${actor.hash}`);
  // The test host is shared by design and holds nothing real,
  // so a room someone left open on it — the owner exercising `?zoom_test=1`
  // over a tunnel, say — is closed here rather than failing the gate. Refusing
  // to run made the gate red whenever anyone had used the shared identity
  // (L1 release gate, 2026-10-01).
  for (const room of existingWorkspace ? await select("rooms", `workspace_id=eq.${existingWorkspace.id}&status=eq.open`) : []) {
    await rpc("close_zoom_room", { p_user_hash: actor.hash, p_room_id: room.id });
  }
  const roomsBefore = existingWorkspace ? await select("rooms", `workspace_id=eq.${existingWorkspace.id}`) : [];
  const usageBefore = existingWorkspace ? await select("zoom_start_usage", `workspace_id=eq.${existingWorkspace.id}`) : [];
  const initialRoomIds = new Set(roomsBefore.map(room => room.id));
  const initialUsageIds = new Set(usageBefore.map(usage => usage.request_id));
  expect(roomsBefore.filter(room => room.status === "open"), "a leftover open room on the shared test host was not closed").toEqual([]);
  const otherContext = await browser.newContext();
  const guestContext = await browser.newContext();
  let attemptedStart = false;
  let ownTicketHash: string | undefined;
  try {
    await page.setViewportSize({ width: 320, height: 1000 });
    await page.goto(`${BASE_URL}/embed/zoom?zoom_test=1`);
    await expect(page.getByRole("button", { name: "Start Q&A", exact: true })).toBeVisible();
    const started = written(page);
    attemptedStart = true;
    await page.getByRole("button", { name: "Start Q&A", exact: true }).click();
    expect((await started).status()).toBe(200);
    await expect(page.locator(".marquee__cell")).toHaveCount(6);
    const code = (await page.locator(".marquee__cell").allTextContents()).join("");
    const [room] = await select("rooms", `code=eq.${code}`);
    const [workspace] = await select("workspaces", `id=eq.${room.workspace_id}`);
    expect(workspace).toMatchObject({ kind: "zoom", zoom_user_hash: actor.hash, clerk_user_id: null, clerk_org_id: null });
    expect(room).toMatchObject({ status: "open", moderation: "ai", participant_cap: 100, ai_question_allowance: 1000 });
    expect((await context.cookies()).some(cookie => cookie.name === "askone_zoom_host" && cookie.httpOnly && cookie.secure)).toBe(true);
    expect((await context.cookies()).some(cookie => /clerk|__session|supabase/.test(cookie.name))).toBe(false);
    // Outside Zoom (L3): no disabled Present, a neutral sentence, and the
    // full-size projector rather than the meeting stage with its toolbar.
    await expect(page.getByRole("button", { name: "Present the wall", exact: true })).toHaveCount(0);
    await expect(page.getByText(OUTSIDE_ZOOM)).toBeVisible();
    await expect(page.locator(".field__error")).toHaveCount(0);
    // The second-screen card stays: the panel cannot tell a second screen from
    // Zoom's own webview (L3 review round 2), and the link works from either.
    await expect(page.getByRole("heading", { name: "Admin link", exact: true })).toBeVisible();
    // The wall as its address to copy (owner, 2026-10-06), and the address is
    // the wall: open what the screen says, the way a person would.
    const fallback = page.getByRole("group", { name: "Projector link", exact: true }).locator(".address");
    await expect(fallback).toHaveText(`${BASE_URL.replace(/^https?:\/\//, "")}/r/${code}/projector`);
    await expect(page.getByRole("button", { name: "Copy projector link", exact: true })).toBeVisible();
    const wall = await context.newPage();
    await wall.goto(`${new URL(BASE_URL).protocol}//${await fallback.innerText()}`);
    await wall.waitForURL(`${BASE_URL}/r/${code}/projector`);
    await expect(wall.locator(".projector")).toBeVisible();
    await expect(wall.getByRole("button", { name: "Share wall and invite everyone" })).toHaveCount(0);
    for (const name of ["Start Q&A", "Close room", ZOOM_KEEP_ACTION]) {
      await expect(wall.getByRole("button", { name, exact: true })).toHaveCount(0);
    }
    await expect(wall.getByRole("button", { name: /^Approve:|^Hide:/ })).toHaveCount(0);
    await wall.close();
    expect(await page.evaluate(() => document.documentElement.scrollWidth === document.documentElement.clientWidth)).toBe(true);

    // A completely separate browser and a different value still find this room.
    const other = await otherContext.newPage();
    await other.goto(`${BASE_URL}/embed/zoom?zoom_test=another-value&uid=another-user`);
    const returning = other.getByRole("link", { name: /^Return to Q&A/ });
    await expect(returning).toHaveAttribute("href", `/embed/zoom?code=${code}`);
    await returning.click();
    await expect(other.getByRole("button", { name: "Close room", exact: true })).toBeVisible();
    expect(await select("rooms", `workspace_id=eq.${room.workspace_id}`)).toHaveLength(roomsBefore.length + 1);

    // The same SDK-error fallback also belongs to an ordinary audience panel:
    // this browser never received a test parameter or any host credential.
    const guest = await guestContext.newPage();
    await guest.goto(`${BASE_URL}/embed/zoom?code=${code}`);
    await expect(guest.getByRole("group", { name: "Projector link", exact: true }).locator(".address"))
      .toHaveText(`${BASE_URL.replace(/^https?:\/\//, "")}/r/${code}/projector`);
    await expect(guest.getByRole("button", { name: "Close room", exact: true })).toHaveCount(0);

    await page.getByRole("link", { name: "Change room", exact: true }).click();
    await expect(page.getByRole("link", { name: /^Return to Q&A/ })).toHaveAttribute("href", `/embed/zoom?code=${code}`);
    await page.getByRole("link", { name: /^Return to Q&A/ }).click();
    // Where the browser grants the clipboard, Copy puts the full join link on
    // it, scheme and all, and says so.
    await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: BASE_URL });
    await page.getByRole("button", { name: "Copy join link", exact: true }).click();
    await expect(page.getByRole("button", { name: "Join link copied", exact: true })).toBeVisible();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(`${BASE_URL}/r/${code}`);
    await page.getByRole("button", { name: "Close room", exact: true }).click();
    const closed = written(page);
    await page.getByRole("dialog", { name: "Close this Q&A", exact: true }).getByRole("button", { name: "Close room", exact: true }).click();
    expect((await closed).status()).toBe(200);
    await expect(page.getByRole("button", { name: "Close room", exact: true })).toHaveCount(0);
    await page.getByRole("link", { name: "Start a new Q&A", exact: true }).click();
    await expect(page.getByRole("button", { name: "Start Q&A", exact: true })).toBeVisible();
    await expect(page.getByText(/You have \d+ rooms? available to keep/)).toBeVisible();
    const issued = written(page);
    await page.getByRole("button", { name: ZOOM_KEEP_ACTION, exact: true }).click();
    expect((await issued).status()).toBe(200);
    const [ticket] = await select("zoom_keep_tickets", `workspace_id=eq.${room.workspace_id}`);
    ownTicketHash = String(ticket.token_hash);
    const keepPage = await openCopiedKeepLink(context, page);
    await keepPage.waitForURL(/\/sign-up\?redirect_url=/);
    expect(new URL(keepPage.url()).searchParams.get("redirect_url")).toBe("/keep");
    expect(new URL(keepPage.url()).searchParams.has("t")).toBe(false);
    expect((await select("rooms", `id=eq.${room.id}`))[0]).toMatchObject({ status: "closed", workspace_id: room.workspace_id });
    await keepPage.close();
  } finally {
    await otherContext.close(); await guestContext.close();
    if (ownTicketHash) await remove("zoom_keep_tickets", `token_hash=eq.${ownTicketHash}`);
    if (attemptedStart) {
      // The fixed host can hold manual-test rooms. Preserve its earlier rooms
      // and counters; only this journey's rows are disposable. Do not manually
      // use this shared identity while the browser suite is running.
      const [workspace] = await select("workspaces", `kind=eq.zoom&zoom_user_hash=eq.${actor.hash}`);
      if (workspace) {
        for (const room of await select("rooms", `workspace_id=eq.${workspace.id}`)) {
          if (!initialRoomIds.has(room.id)) await remove("rooms", `id=eq.${room.id}`);
        }
        for (const usage of await select("zoom_start_usage", `workspace_id=eq.${workspace.id}`)) {
          if (!initialUsageIds.has(usage.request_id)) await remove("zoom_start_usage", `request_id=eq.${usage.request_id}`);
        }
        if (!existingWorkspace && !(await select("rooms", `workspace_id=eq.${workspace.id}`)).length) {
          await remove("workspaces", `id=eq.${workspace.id}&kind=eq.zoom&zoom_user_hash=eq.${actor.hash}`);
        }
      }
    }
  }
});

/** Zoom's webview opens nothing, so the panel shows the keep link to copy;
 *  the test reads it from that field and opens it itself (L2). */
async function openCopiedKeepLink(context: import("@playwright/test").BrowserContext, scope: import("@playwright/test").Page | import("@playwright/test").FrameLocator) {
  const field = scope.getByRole("textbox", { name: "Keep link", exact: true });
  await expect(field).toBeVisible();
  const url = await field.inputValue();
  expect(url).toMatch(/\/k\/[A-Za-z0-9_-]{43}$/);
  // The same icon copy control as every other link in the panel (2026-10-06).
  await expect(scope.getByRole("button", { name: "Copy keep link", exact: true })).toHaveClass(/mono-action--icon/);
  const keepPage = await context.newPage();
  await keepPage.goto(url);
  return keepPage;
}
