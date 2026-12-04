import { WALL_EMPTY_TITLE } from "../../src/components/screens/ProjectorScreen";
import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { insert, rpc, select, update, remove } from "./support/seeded";
import { BASE_URL } from "./support/server";

/* Real phone browser, Next routes, visitor cookies and development Postgres.
 * Only the host is replaced: fixtures prepare/open through the production RPCs.
 * No audience identity is forged, and no participant is seeded directly. */
const workspaces: string[] = [];
const WAITING = "This room hasn't opened yet";
const PRIVATE_NOTE = "PREPARED-HOST-NOTE-CANARY";

async function fixture({ scheduled = true, name = "Tomorrow's workshop" } = {}) {
  const [workspace] = await insert("workspaces", {
    kind: "organization", clerk_org_id: `org_e2e_prepared_${randomUUID()}`,
  });
  workspaces.push(String(workspace.id));
  const code = `P${randomUUID().replaceAll("-", "").slice(0, 5).toUpperCase()}`;
  const [room] = await rpc("prepare_room", {
    p_workspace_id: workspace.id, p_code: code, p_name: name,
    p_moderated: true, p_request_id: randomUUID(), p_prepared_limit: 20,
    p_starts_at: scheduled ? "2026-09-23T16:00:00Z" : null,
    p_starts_tz: scheduled ? "Europe/Warsaw" : null,
  });
  await update("rooms", `id=eq.${room.id}`, { description: PRIVATE_NOTE });
  return { id: String(room.id), code, name };
}

test.afterEach(async () => {
  for (const id of workspaces.splice(0)) await remove("workspaces", `id=eq.${id}`);
});

async function open(roomId: string) {
  await rpc("open_prepared_room", { p_room_id: roomId, p_participant_cap: 100, p_open_limit: 1 });
}

async function ask(page: Page, text: string) {
  await page.getByLabel("Ask a question").fill(text);
  const written = page.waitForResponse((response) =>
    response.request().method() === "POST" && response.url().endsWith("/participate"));
  await page.getByRole("button", { name: "Ask", exact: true }).click();
  expect((await written).status()).toBe(200);
}

test("waits on a 390px phone without cookies or admission, then opens through polling", async ({ browser }) => {
  const room = await fixture({ name: "<script>alert('prepared-xss')</script>" });
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, timezoneId: "America/New_York" });
  try {
    const page = await context.newPage();
    const posts: string[] = [];
    page.on("request", (request) => {
      if (request.method() === "POST" && new URL(request.url()).pathname.startsWith(`/r/${room.code}`)) {
        posts.push(request.url());
      }
    });
    page.on("dialog", async (dialog) => {
      await dialog.dismiss();
      throw new Error("A prepared room name became executable markup.");
    });
    const response = await page.goto(`${BASE_URL}/r/${room.code}`);
    const html = await response!.text();
    expect(html).not.toContain(PRIVATE_NOTE);
    expect(html).not.toContain(room.id);
    await expect(page.getByText(room.name, { exact: true })).toBeVisible();
    await expect(page.getByRole("heading", { name: WAITING, exact: true })).toBeVisible();
    // The advertised clock is Warsaw's, although this browser is in New York.
    await expect(page.getByText("Starts Sep 23, 18:00 · Europe/Warsaw", { exact: true })).toBeVisible();
    await expect(page.getByLabel("Ask a question")).toHaveCount(0);
    await expect(page.getByText("Turn cookies on to join this room.")).toHaveCount(0);
    // No queue, no composer, no question filter. The filter is asserted by its
    // role rather than by `.tabs`: design stage C gave the theme control the
    // same class as a segmented group, so the old selector stopped meaning
    // "no filter" and started meaning "no tabs-shaped element on the page" —
    // which a prepared room legitimately has, in its head.
    await expect(page.locator(".qrow, .field")).toHaveCount(0);
    await expect(page.getByRole("tab")).toHaveCount(0);
    await expect(page.locator(".roomhead script")).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth === document.documentElement.clientWidth)).toBe(true);

    // Observe an actual refresh before asserting no bootstrap happened; merely
    // checking the server's first paint would miss the hydration effect.
    await page.waitForResponse((poll) => poll.request().method() === "GET"
      && new URL(poll.url()).pathname === `/r/${room.code}`
      && poll.request().headers()["rsc"] === "1", { timeout: 15_000 });
    expect(posts).toEqual([]);
    expect((await context.cookies()).some((cookie) => cookie.name === "askone_visitor")).toBe(false);
    expect(await select("participants", `room_id=eq.${room.id}&select=id`)).toEqual([]);

    await open(room.id);
    await expect(page.getByLabel("Ask a question")).toBeEnabled({ timeout: 15_000 });
    await expect(page.getByRole("heading", { name: WAITING, exact: true })).toHaveCount(0);
    await expect(page.getByText("Starts Sep 23, 18:00 · Europe/Warsaw", { exact: true })).toHaveCount(0);
    await expect.poll(async () => (await context.cookies()).some((cookie) => cookie.name === "askone_visitor")).toBe(true);
    // Cookie bootstrap still admits nobody. The first action admits once.
    expect(await select("participants", `room_id=eq.${room.id}&select=id`)).toEqual([]);
    await ask(page, "Now the room can take my question.");
    await expect(page.getByText("Now the room can take my question.", { exact: true })).toBeVisible();
    expect(await select("participants", `room_id=eq.${room.id}&select=id`)).toHaveLength(1);
  } finally {
    await context.close();
  }
});

test("an undated prepared room never demands cookies from a browser that disables them", async ({ page }) => {
  const room = await fixture({ scheduled: false });
  await page.addInitScript(() => Object.defineProperty(navigator, "cookieEnabled", { get: () => false }));
  await page.goto(`/r/${room.code}`);
  await expect(page.getByRole("heading", { name: WAITING, exact: true })).toBeVisible();
  await expect(page.getByText(/^Starts /)).toHaveCount(0);
  await expect(page.getByText("Turn cookies on to join this room.")).toHaveCount(0);
  await expect(page.getByLabel("Ask a question")).toHaveCount(0);
  expect(await select("participants", `room_id=eq.${room.id}&select=id`)).toEqual([]);
});

test("the prepared projector always shows QR and replaces its waiting line after opening", async ({ page }) => {
  const room = await fixture();
  await page.setViewportSize({ width: 1920, height: 1080 });
  const response = await page.goto(`/r/${room.code}/projector`);
  expect(await response!.text()).not.toContain(PRIVATE_NOTE);
  await expect(page.getByRole("heading", { name: room.name, exact: true })).toBeVisible();
  await expect(page.locator(".projector__foot")).toHaveText(WAITING);
  await expect(page.locator(".qr__code svg")).toBeVisible();
  await expect(page.locator(".qr__code rect")).toHaveAttribute("fill", "var(--qr-paper)");
  await expect(page.locator(".qr__code path")).toHaveAttribute("fill", "var(--qr-ink)");
  await expect(page.getByText(WALL_EMPTY_TITLE)).toHaveCount(0);
  await expect(page.locator(".projector button, .projector a")).toHaveCount(0);
  expect((await page.context().cookies()).some((cookie) => cookie.name === "askone_visitor")).toBe(false);
  expect(await select("participants", `room_id=eq.${room.id}&select=id`)).toEqual([]);

  await open(room.id);
  await expect(page.locator(".projector__foot")).toContainText(`/r/${room.code}`, { timeout: 15_000 });
  await expect(page.locator(".qr__code svg")).toBeVisible();
});

test("another room's returned cookie grants no prepared admission or private question visibility", async ({ page }) => {
  const first = await fixture({ scheduled: false });
  const prepared = await fixture();
  await open(first.id);
  await page.goto(`/r/${first.code}`);
  await ask(page, "OTHER-ROOM-PRIVATE-PENDING-CANARY");
  const named = await page.request.post(`/r/${first.code}/participate`, {
    headers: { Origin: BASE_URL }, data: { action: "name", name: "OTHER-VISITOR-CANARY" },
  });
  expect(named.status()).toBe(200);
  expect((await page.context().cookies()).some((cookie) => cookie.name === "askone_visitor")).toBe(true);
  const [question] = await select("questions", `room_id=eq.${first.id}&select=id`);

  const response = await page.goto(`/r/${prepared.code}`);
  const html = await response!.text();
  for (const privateText of ["OTHER-ROOM-PRIVATE-PENDING-CANARY", "OTHER-VISITOR-CANARY", PRIVATE_NOTE]) {
    expect(html).not.toContain(privateText);
  }
  await expect(page.getByRole("heading", { name: WAITING, exact: true })).toBeVisible();
  for (const data of [
    { action: "ask", text: "Refuse this before opening.", requestId: randomUUID() },
    { action: "name", name: "No prepared admission" },
    { action: "vote", questionId: question.id, voted: true },
  ]) {
    const refused = await page.request.post(`/r/${prepared.code}/participate`, { headers: { Origin: BASE_URL }, data });
    expect(refused.status()).toBe(400);
    expect((await refused.json()).error).toMatch(/not.*open|hasn['’]t opened|closed/i);
  }
  expect(await select("participants", `room_id=eq.${prepared.id}&select=id`)).toEqual([]);
  expect(await select("questions", `room_id=eq.${prepared.id}&select=id`)).toEqual([]);

  await open(prepared.id);
  await expect(page.getByLabel("Ask a question")).toBeEnabled({ timeout: 15_000 });
  await expect(page.getByRole("button", { name: "Guest · add a name", exact: true })).toBeVisible();
  await expect(page.getByText("OTHER-ROOM-PRIVATE-PENDING-CANARY", { exact: true })).toHaveCount(0);
  await ask(page, "A separate question in this room.");
  const [firstVisitor] = await select("participants", `room_id=eq.${first.id}&select=id,token_hash`);
  const [secondVisitor] = await select("participants", `room_id=eq.${prepared.id}&select=id,token_hash,display_name`);
  expect(secondVisitor.id).not.toBe(firstVisitor.id);
  expect(secondVisitor.token_hash).toBe(firstVisitor.token_hash);
  expect(secondVisitor.display_name).toBeNull();
});
