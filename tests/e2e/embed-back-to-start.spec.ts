import { randomUUID } from "node:crypto";
import { expect, test, type Frame } from "@playwright/test";
import { ZOOM_KEEP_ACTION } from "../../src/lib/zoom-policy";
import { encryptZoomContext } from "../support/zoom-context";
import { BASE_URL } from "./support/server";
import { insert, remove, rpc } from "./support/seeded";
import { zoomActor, zoomHome } from "./support/zoom";

/* A closed room the panel shows without host controls (owner, 2026-10-07, in
   Zoom on production: "My screen starts with a Closed room. There is no back
   to an initial screen").

   Real: the running build, its routes, cookies and SQL, encrypted Zoom
   contexts, and Next's client navigation. Fake: both meeting parents and
   their SDKs (none loads here), and Google's sign-in script, served as a
   stand-in as in `meet-sign-in.spec.ts`. What only a real Zoom client can
   show — when it sends its context — is not tested here. */

test.use({ launchOptions: { args: ["--disable-features=LocalNetworkAccessChecks"] } });
const CLOSED = "This room is closed. Asking and voting are off.";
const written = (page: import("@playwright/test").Page) => page.waitForResponse(r =>
  r.request().method() === "POST" && new URL(r.url()).pathname === "/embed/zoom");

/** Marks the document, so a later read proves a navigation kept it: the
 *  meeting SDK session lives in it, and Meet's cannot be rebuilt on a full
 *  load without its `meet_sdk` parameter. */
const mark = (frame: Frame) => frame.evaluate(() => { (window as unknown as { __askoneKept?: boolean }).__askoneKept = true; });
const kept = (frame: Frame) => frame.evaluate(() => (window as unknown as { __askoneKept?: boolean }).__askoneKept === true);

test("a Zoom host the panel no longer recognises gets Back to start on their closed room, and a fresh Zoom context restores the host", async ({ context, page }) => {
  const actor = zoomActor();
  try {
    const frame = await zoomHome(context, page, actor.uid);
    const started = written(page);
    await frame.getByRole("button", { name: "Start Q&A", exact: true }).click();
    expect((await started).status()).toBe(200);
    await expect(frame.locator(".marquee__cell")).toHaveCount(6);
    const code = (await frame.locator(".marquee__cell").allTextContents()).join("");
    await frame.getByRole("button", { name: "Close room", exact: true }).click();
    const closed = written(page);
    await frame.getByRole("dialog", { name: "Close this Q&A", exact: true }).getByRole("button", { name: "Close room", exact: true }).click();
    expect((await closed).status()).toBe(200);
    await expect(frame.getByRole("link", { name: "Start a new Q&A", exact: true })).toBeVisible();

    // The credential lapses (it lasts six hours), and the panel loads the
    // room's own address. Zoom sends its context only when AskOne is opened
    // from Apps, so this load carries none — the owner's state.
    await context.clearCookies({ name: "askone_zoom_host" });
    const child = page.frames().find(f => f.url().startsWith(BASE_URL))!;
    await child.goto(`${BASE_URL}/embed/zoom?code=${code}`);
    await expect(frame.getByText(CLOSED, { exact: true })).toBeVisible();
    for (const host of ["Start a new Q&A", ZOOM_KEEP_ACTION, "Close room", "Present the wall"]) {
      await expect(frame.getByRole("button", { name: host, exact: true }).or(frame.getByRole("link", { name: host, exact: true }))).toHaveCount(0);
    }
    const back = frame.getByRole("link", { name: "Back to start", exact: true });
    await expect(back).toHaveClass(/btn--primary/);
    await expect(back).toHaveAttribute("href", "/embed/zoom?choose=1");
    await expect(frame.locator(".btn--primary")).toHaveCount(1);

    // Back to start stays in the document. Without a credential Zoom's start
    // screen is the picker: no address can bring Start back until Zoom sends
    // its context again.
    await mark(child);
    await back.click();
    await expect(frame.getByLabel("Room code or link")).toBeVisible();
    await expect(frame.getByRole("button", { name: "Start Q&A", exact: true })).toHaveCount(0);
    expect(new URL(child.url()).search).toBe("?choose=1");
    expect(await kept(child)).toBe(true);

    // Would a valid context on the room's address have restored the host? It
    // does: the proxy reads it on any `/embed/zoom` load, query or not.
    await context.setExtraHTTPHeaders({ "x-zoom-app-context": encryptZoomContext({
      uid: actor.uid, typ: "meeting", ts: Date.now() - 1000, exp: Date.now() + 15 * 60_000,
    }) });
    await child.goto(`${BASE_URL}/embed/zoom?code=${code}`);
    await context.setExtraHTTPHeaders({});
    await expect(frame.getByRole("link", { name: "Start a new Q&A", exact: true })).toBeVisible();
    await expect(frame.getByRole("button", { name: ZOOM_KEEP_ACTION, exact: true })).toBeVisible();
    await expect(frame.getByRole("link", { name: "Back to start", exact: true })).toHaveCount(0);
  } finally {
    await actor.cleanup();
  }
});

const MEET_PARENT = "https://meet.google.com/askone-back-to-start";
/** Google Identity Services, as far as the signed-out panel calls it. */
const GIS_STUB = "window.google={accounts:{id:{initialize(){},prompt(){},renderButton(){},cancel(){}}}};";

test("Meet: a closed room shown without host controls gets Back to start, which reaches Google sign-in with meet_sdk kept", async ({ context, page }) => {
  const [workspace] = await insert("workspaces", { kind: "organization", clerk_org_id: `org_back_${randomUUID()}` });
  try {
    const code = `B${randomUUID().replaceAll("-", "").slice(0, 5).toUpperCase()}`;
    const [room] = await rpc("open_room", { p_workspace_id: workspace.id, p_code: code, p_name: "Closed in Meet", p_participant_cap: 100, p_open_limit: 1, p_moderated: false });
    await rpc("close_room", { p_room_id: room.id, p_recipient_hash: "b".repeat(64) });
    await context.route("https://accounts.google.com/**", route => new URL(route.request().url()).pathname === "/gsi/client"
      ? route.fulfill({ contentType: "text/javascript", body: GIS_STUB }) : route.fulfill({ status: 404, body: "" }));
    await context.route(MEET_PARENT, route => route.fulfill({ contentType: "text/html", body:
      `<!doctype html><html><body><iframe title="AskOne" width="360" height="900" src="${BASE_URL}/embed/meet?code=${code}&meet_sdk=token-abc"></iframe></body></html>` }));
    await page.goto(MEET_PARENT);
    const frame = page.frameLocator('iframe[title="AskOne"]');
    await expect(frame.getByText(CLOSED, { exact: true })).toBeVisible();
    // Before this release Meet's room view had no way out at all.
    const back = frame.getByRole("link", { name: "Back to start", exact: true });
    await expect(back).toHaveClass(/btn--primary/);
    await expect(back).toHaveAttribute("href", "/embed/meet?meet_sdk=token-abc");
    await expect(frame.getByRole("button", { name: "Start activity for everyone", exact: true })).toHaveCount(0);

    const child = page.frames().find(f => f.url().startsWith(BASE_URL))!;
    await mark(child);
    await back.click();
    // Not the picker `choose=1` would show: the Meet start screen, which for
    // someone without a Meet host cookie is Google sign-in.
    await expect(frame.getByRole("heading", { name: "AskOne in Google Meet" })).toBeVisible();
    await expect(frame.getByText("Sign in with Google to start a Q&A.", { exact: true })).toBeVisible();
    expect(new URL(child.url()).searchParams.get("meet_sdk")).toBe("token-abc");
    expect(await kept(child)).toBe(true);
  } finally {
    await remove("workspaces", `id=eq.${workspace.id}`);
  }
});
