import { randomUUID } from "node:crypto";
import { expect, test, type BrowserContext, type Route } from "@playwright/test";
import { insert, rpc, select, remove } from "./support/seeded";
import { BASE_URL } from "./support/server";
import { ROOM_OFFER } from "../../src/components/kit/RoomBrand";

// Real Next routes, headers, cookie jar, app fetches and hosted dev Postgres.
// Fake: vendor parent HTML/native SDK. The allowed Meet origin is fulfilled
// locally, never fetched; the iframe loads the running test server directly,
// so the browser's Origin, CSP and cookie handling are its own. No CSP is stripped.
//
// Measured on `2026-09-20` (gate 1 of release K1): a response delivered
// through `route.fulfill` loses its `Partitioned` attribute — Chromium stored
// the served cookie with no partition key — while the same response over a
// real socket is partitioned under `https://google.com`. So the app origin is
// not proxied. A public https page framing `http://localhost` trips Chrome's
// local-network-access check, which no deployment meets and no test wants;
// it is switched off for this file alone.
const APP = BASE_URL;
const PARENT = "https://meet.google.com/askone-test";
test.use({ launchOptions: { args: ["--disable-features=LocalNetworkAccessChecks"] } });
const owned: string[] = [];
async function fixture() {
  const [workspace] = await insert("workspaces", { kind: "organization", clerk_org_id: `org_embed_${randomUUID()}` });
  owned.push(String(workspace.id));
  const code = `E${randomUUID().replaceAll("-", "").slice(0, 5).toUpperCase()}`;
  const [room] = await rpc("open_room", { p_workspace_id: workspace.id, p_code: code, p_name: "Embedded Q&A", p_participant_cap: 100, p_open_limit: 1, p_moderated: false });
  return { id: String(room.id), code };
}
test.afterEach(async () => { for (const id of owned.splice(0)) await remove("workspaces", `id=eq.${id}`); });

async function parent(context: BrowserContext, source: string, width = 320, height = 800) {
  await context.route(PARENT, route => route.fulfill({ contentType: "text/html", body:
    `<!doctype html><html><body><iframe title="AskOne" width="${width}" height="${height}" src="${APP}${source}"></iframe></body></html>` }));
}

async function withoutSetCookie(route: Route) {
  // Node fetch has no cookie jar. route.fetch uses the context's API cookie jar
  // and could itself store the Set-Cookie this helper exists to withhold.
  const response = await fetch(route.request().url(), {
    method: route.request().method(), body: route.request().postData(), redirect: "manual",
    headers: await route.request().allHeaders(),
  });
  const headers = Object.fromEntries(response.headers);
  delete headers["content-encoding"]; delete headers["content-length"]; delete headers["set-cookie"];
  await route.fulfill({ status: response.status, headers, body: Buffer.from(await response.arrayBuffer()) });
}

test("a cross-site side panel asks, reloads and votes as exactly the same partitioned participant", async ({ context, page }) => {
  const room = await fixture();
  await parent(context, `/embed/meet?code=${room.code}`);
  const vendorRequests: string[] = [];
  page.on("request", request => { if (/clerk|clarity|gstatic|appssdk\.zoom/.test(request.url())) vendorRequests.push(request.url()); });
  await page.goto(PARENT);
  const frame = page.frameLocator('iframe[title="AskOne"]');
  const question = "A question from the meeting side panel";
  await frame.getByLabel("Ask a question", { exact: true }).fill(question);
  const sent = page.waitForResponse(response => response.url().endsWith("/participate") && response.request().method() === "POST");
  await frame.getByRole("button", { name: "Ask", exact: true }).click();
  const response = await sent;
  expect(response.status()).toBe(200);
  expect(response.request().headers().origin).toBe(APP);
  await expect(frame.getByText("you asked this", { exact: true })).toBeVisible();
  // Backlog 16: inside a meeting the acquisition slot is the address as text,
  // never a new-tab link the meeting's webview cannot open.
  await expect(frame.locator(".room-brand")).toContainText(ROOM_OFFER);
  await expect(frame.locator(".room-brand .room-brand__address")).toHaveText("askone.org");
  await expect(frame.locator(".room-brand a")).toHaveCount(0);
  await expect(frame.getByRole("link", { name: /Create your own room/ })).toHaveCount(0);
  const before = await select("participants", `room_id=eq.${room.id}&select=id,token_hash`);
  expect(before).toHaveLength(1);
  const cookie = (await context.cookies()).find(item => item.name === "askone_embed_visitor");
  expect(cookie).toMatchObject({ secure: true, httpOnly: true, sameSite: "None", path: "/embed", partitionKey: "https://google.com" });
  expect((await context.cookies()).some(item => item.name === "askone_visitor")).toBe(false);
  await page.reload();
  const row = frame.locator(".qrow").filter({ hasText: question });
  await expect(row.getByText("you asked this", { exact: true })).toBeVisible();
  await expect(row.getByRole("button", { name: /upvote/i })).toHaveAttribute("aria-pressed", "true");
  // Desired-state replay cannot add a second vote, even after frame reload.
  const [q] = await select("questions", `room_id=eq.${room.id}&select=id`);
  const child = page.frames().find(item => item.url().startsWith(APP))!;
  expect(await child.evaluate(async ({ code, id }) => {
    const vote = () => fetch(`/embed/r/${code}/participate`, { method: "POST", credentials: "same-origin",
      headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "vote", questionId: id, voted: true }) }).then(response => response.status);
    return [await vote(), await vote()];
  }, { code: room.code, id: q.id })).toEqual([200, 200]);
  expect(await select("participants", `room_id=eq.${room.id}&select=id,token_hash`)).toEqual(before);
  expect(await select("votes", `question_id=eq.${q.id}&select=participant_id`)).toHaveLength(1);
  expect(await child.evaluate(() => document.documentElement.scrollWidth === document.documentElement.clientWidth)).toBe(true);
  expect(vendorRequests).toEqual([]);
  // A normal tab under a different top-level site has a different partition.
  const ordinary = await context.newPage();
  await ordinary.goto(`${APP}/embed/meet?code=${room.code}`);
  await expect(ordinary.getByText("you asked this", { exact: true })).toHaveCount(0);
});

test("blocked iframe storage reuses the cookie explanation and admits nobody", async ({ context, page }) => {
  const room = await fixture();
  await parent(context, `/embed/zoom?code=${room.code}`);
  // Model a browser that refuses the Set-Cookie, without mocking the readiness
  // response or navigator.cookieEnabled (which may still report true).
  await context.route(`${APP}/embed/visitor`, route => withoutSetCookie(route));
  await page.goto(PARENT);
  const frame = page.frameLocator("iframe");
  await expect(frame.getByText("Turn cookies on to join this room.", { exact: true })).toBeVisible();
  await expect(frame.getByLabel("Ask a question", { exact: true })).toHaveCount(0);
  expect(await select("participants", `room_id=eq.${room.id}&select=id`)).toEqual([]);
});

test("only embed responses are frameable; ordinary room, member and root routes stay denied", async ({ request }) => {
  const room = await fixture();
  for (const path of ["/embed/meet", "/embed/zoom", `/embed/meet?code=${room.code}`, `/embed/zoom/stage?code=${room.code}`]) {
    const response = await request.get(path);
    expect(response.status()).toBe(200);
    expect(response.headers()["x-frame-options"]).toBeUndefined();
    expect(response.headers()["content-security-policy"].match(/frame-ancestors[^;]+/)?.[0]).toBe("frame-ancestors https://meet.google.com https://zoom.us https://*.zoom.us");
    expect(response.headers()["x-content-type-options"]).toBe("nosniff");
  }
  for (const path of ["/", "/rooms", `/r/${room.code}`]) {
    const response = await request.get(path, { maxRedirects: 0 });
    expect(response.headers()["x-frame-options"]).toBe("DENY");
    expect(response.headers()["content-security-policy"]).toContain("frame-ancestors 'none'");
  }
});

// The caption sat directly on the input for several releases, on the narrowest
// panel this product renders. Nothing could go red: every locator resolved and
// every `toBeVisible()` passed, because a DOM assertion cannot see a layout
// — and release row 22 photographs this very screen at
// 390px, where a caption touching its box reads as a style rather than as a
// defect, since a picture cannot say what the spacing was supposed to be. The
// fix is the kit's own `FieldGroup`, so what is pinned here is the primitive's
// column, not a number invented for this screen.
// The install lands here, not on the OAuth redirect. Zoom appends its
// authorization code to the **Home URL** — a second thing it does, separate
// from the redirect URL, which is `/embed/zoom/install` and correct and drops
// its query. Read as a room code, that ended the whole install on the 404's
// "This room isn't open." (owner, `2026-09-22`, installing the app twice with
// the dashboard already right). The unit tests hold `embedPickerPath`; this
// holds the call site, without which the rule is a comment with a test
// attached.
test("a freshly installed panel carrying Zoom's OAuth code lands on the picker, not a 404", async ({ page }) => {
  const oauth = "cWyZEJoP4IA5B_PIZtXR4WbuNklAqfKlw";
  await page.goto(`${APP}/embed/zoom?code=${oauth}`);

  // The install can continue: the picker is on screen, by its own control.
  await expect(page.getByRole("button", { name: "Open room", exact: true })).toBeVisible();
  await expect(page.getByText("This room isn’t open.")).toHaveCount(0);

  // And the credential is gone from the address bar, so it is out of history
  // and out of any referrer. Asserted against the value, not against `code=`.
  expect(page.url()).not.toContain(oauth);
  expect(new URL(page.url()).pathname).toBe("/embed/zoom");

  // A well-formed code for a room that does not exist is a different case and
  // keeps its 404 — ids are unguessable, so not-found and not-owned answer the
  // same way. Pinned here because the redirect above is
  // one `safeParse` away from swallowing it.
  await page.goto(`${APP}/embed/zoom?code=ZZZZZZ`);
  await expect(page.getByText("This room isn’t open.")).toBeVisible();
});

test("the room picker's caption clears the input it names", async ({ context, page }) => {
  // `choose=1`: the picker itself. With Meet sign-in configured (the harness,
  // like production) bare `/embed/meet` is the signed-out panel, which holds
  // the same form and is measured in `meet-sign-in.spec.ts`.
  await parent(context, "/embed/meet?choose=1", 320, 800);
  await page.goto(PARENT);
  const frame = page.frameLocator("iframe");
  await expect(frame.getByRole("button", { name: "Open room", exact: true })).toBeVisible();
  // Positively, before measuring: the geometry below reads `null` when the
  // primitive is absent, and a poll that times out on `null` reports a missing
  // gap when the truth is a missing component. Name the component too.
  await expect(frame.locator(".field__group > .label")).toHaveText("Room code or link");
  const child = page.frames().find(item => item.url().startsWith(APP))!;
  // Both rects in one `evaluate`, so nothing still mounting can move one
  // between two readings (the one-layout rule).
  const read = () => {
    const label = document.querySelector(".field__group > .label");
    const input = document.querySelector(".field__group > .field__input");
    if (!label || !input) return null;
    const caption = label.getBoundingClientRect(), box = input.getBoundingClientRect();
    return { gap: Math.round(box.top - caption.bottom), offset: Math.round(box.left - caption.left) };
  };
  // `.field__group` is a column with `gap: var(--s-2)`, measured 6px here; the
  // floor is 4 so a token rescale does not fail a test about collision.
  await expect.poll(async () => (await child.evaluate(read))?.gap ?? null).toBeGreaterThanOrEqual(4);
  const geometry = (await child.evaluate(read))!;
  expect(geometry.offset, "a caption and its input share a left edge").toBe(0);
});

for (const vendor of ["meet", "zoom"]) for (const [width, height] of [[1280, 720], [960, 540]]) {
  test(`the reused ${vendor} wall fits a short ranked queue at ${width}x${height}`, async ({ context, page }) => {
    const room = await fixture();
    // A stored hash is 64 hex characters (`participants_token_hash_check`).
    const [participant] = await rpc("join_room", { p_room_id: room.id, p_token_hash: randomUUID().replaceAll("-", "").repeat(2) });
    for (const question of ["What did we learn?", "What should we try next?", "How will we measure progress?"]) {
      await rpc("ask_question", { p_room_id: room.id, p_participant_id: participant.id, p_body: question, p_request_id: randomUUID() });
    }
    await page.emulateMedia({ colorScheme: width === 960 ? "light" : "dark" });
    await parent(context, `/embed/${vendor}/stage?code=${room.code}`, width, height);
    await page.setViewportSize({ width: width + 40, height: height + 40 });
    await page.goto(PARENT);
    const frame = page.frameLocator("iframe");
    await expect(frame.locator(".projector")).toBeVisible();
    await expect(frame.locator(".projector__q")).toHaveCount(3);
    await expect(frame.getByLabel("Ask a question", { exact: true })).toHaveCount(0);
    const child = page.frames().find(item => item.url().startsWith(APP))!;
    expect(await child.evaluate(() => document.documentElement.scrollWidth === document.documentElement.clientWidth)).toBe(true);
    expect(await child.evaluate(() => document.documentElement.scrollHeight <= window.innerHeight)).toBe(true);
    expect((await context.cookies()).some(item => item.name === "askone_embed_visitor")).toBe(false);
  });
}
