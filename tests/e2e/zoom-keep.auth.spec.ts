import { ZOOM_KEEP_ACTION } from "../../src/lib/zoom-policy";
import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import type { Tables } from "@/lib/database.types";
import { readAuthSeed, signInAsHost } from "./support/host";
import { insert, remove, rpc, select } from "./support/seeded";
import { zoomActor, zoomHome } from "./support/zoom";
import { BASE_URL } from "./support/server";

// Real cookie handoff, clean sign-in URL, Clerk development session, active
// organization, authorization and atomic keep. Simulated Zoom parent without a native SDK;
// source content and a full target are seeded owned fixtures, not browser writes.
test.use({ launchOptions: { args: ["--disable-features=LocalNetworkAccessChecks"] } });

test("keeping lists names/counts, warns about a full organization, confirms after sign-in and consumes once", async ({ context, page }) => {
  test.setTimeout(180_000);
  const seed = readAuthSeed(), actor = zoomActor(), ownedRooms: string[] = [];
  const code = () => randomUUID().replaceAll("-", "").slice(0, 6).toUpperCase();
  try {
    const [workspace] = await select("workspaces", `clerk_org_id=eq.${seed.hostA.orgId}`);
    expect(workspace).toBeTruthy();
    const existing = await select("rooms", `workspace_id=eq.${workspace.id}&status=eq.open`);
    if (!existing.length) {
      const [target] = await rpc("open_room", { p_workspace_id: workspace.id, p_code: code(), p_name: "Existing organization Q&A",
        p_participant_cap: 100, p_open_limit: 1, p_moderated: false });
      ownedRooms.push(String(target.id)); existing.push(target);
    }
    const args = { p_user_hash: actor.hash, p_user_day_hash: actor.dayHash,
      p_ip_day_hash: randomUUID().replaceAll("-", "").repeat(2), p_day: actor.day };
    const [firstResult] = await rpc("start_zoom_room", { ...args, p_request_id: randomUUID(), p_code: code(), p_local_time: "14:05" });
    expect(firstResult.kind).toBe("started"); const first = firstResult.room as Tables<"rooms">; ownedRooms.push(first.id);
    await insert("questions", { room_id: first.id, body: "Kept question", status: "approved" });
    const [secondResult] = await rpc("start_zoom_room", { ...args, p_request_id: randomUUID(), p_code: code(), p_local_time: "14:30", p_confirm_room_id: first.id });
    expect(secondResult.kind).toBe("started"); const second = secondResult.room as Tables<"rooms">; ownedRooms.push(second.id);
    const frame = await zoomHome(context, page, actor.uid, `?code=${second.code}`);
    await frame.getByRole("button", { name: ZOOM_KEEP_ACTION, exact: true }).click();
    // Zoom's webview opens nothing, so the link is copied out of the panel.
    const field = frame.getByRole("textbox", { name: "Keep link", exact: true });
    await expect(field).toBeVisible();
    const keepUrl = await field.inputValue();
    expect(keepUrl).toMatch(/\/k\/[A-Za-z0-9_-]{43}$/);
    const keepPage = await context.newPage();
    await keepPage.goto(keepUrl);
    // Zoom arrivals are mostly new, so /keep sends them to sign-up first; an
    // existing account signs in from there, as signInAsHost does below.
    await keepPage.waitForURL(/\/sign-up\?redirect_url=/);
    expect(new URL(keepPage.url()).searchParams.get("redirect_url")).toBe("/keep");
    expect(new URL(keepPage.url()).searchParams.has("t")).toBe(false);
    const cookie = (await context.cookies()).find(c => c.name === "askone_zoom_keep");
    expect(cookie && { path: cookie.path, httpOnly: cookie.httpOnly, sameSite: cookie.sameSite })
      .toEqual({ path: "/keep", httpOnly: true, sameSite: "Lax" });
    expect(await select("zoom_keep_tickets", `workspace_id=eq.${first.workspace_id}`)).toHaveLength(1);
    await signInAsHost(keepPage, seed.hostA.email, "/keep");
    expect(new URL(keepPage.url()).pathname).toBe("/keep");
    expect(new URL(keepPage.url()).search).toBe("");
    await expect(keepPage.getByRole("heading", { name: "Keep 2 rooms", exact: true })).toBeVisible();
    const firstRow = keepPage.locator(".panel__pane").filter({ has: keepPage.getByRole("heading", { name: first.name, exact: true }) });
    await expect(firstRow.getByText("1 question", { exact: true })).toBeVisible();
    const secondRow = keepPage.locator(".panel__pane").filter({ has: keepPage.getByRole("heading", { name: second.name, exact: true }) });
    await expect(secondRow.getByText("0 questions", { exact: true })).toBeVisible();
    await expect(keepPage.getByText(/This organization is at its open-room limit/)).toBeVisible();
    await expect(keepPage.getByText(/Keeping will close “Q&A, 14:30”/)).toBeVisible();
    // A GET and successful sign-in cannot move anything by themselves.
    expect(await select("rooms", `workspace_id=eq.${first.workspace_id}`)).toHaveLength(2);
    await keepPage.setViewportSize({ width: 390, height: 844 });
    expect(await keepPage.evaluate(() => document.documentElement.scrollWidth === document.documentElement.clientWidth)).toBe(true);
    await keepPage.setViewportSize({ width: 1280, height: 900 });
    const confirmed = keepPage.waitForResponse(r => r.request().method() === "POST" && new URL(r.url()).pathname === "/keep");
    await keepPage.getByRole("button", { name: /^Keep these rooms in / }).click();
    const response = await confirmed;
    expect(response.headers()["x-clerk-auth-status"], "Clerk refused an authenticated keep action").not.toBe("signed-out");
    expect([200, 303]).toContain(response.status());
    await keepPage.waitForURL(`${BASE_URL}/rooms`);
    await expect(keepPage.getByText(first.name, { exact: true })).toBeVisible();
    await expect(keepPage.getByText(second.name, { exact: true })).toBeVisible();
    for (const room of [first, second]) {
      const [moved] = await select("rooms", `id=eq.${room.id}`);
      expect(moved).toMatchObject({ workspace_id: workspace.id, code: room.code, status: "closed" });
    }
    for (const target of existing) expect((await select("rooms", `id=eq.${target.id}`))[0].status).toBe("open");
    expect(await select("workspaces", `id=eq.${first.workspace_id}`)).toEqual([]);
    expect(await select("zoom_keep_tickets", `workspace_id=eq.${first.workspace_id}`)).toEqual([]);
    // The ticket cookie is deliberately left to expire: clearing it from the
    // action rerendered /keep around a consumed ticket (L1 round 1). What must
    // hold is that it now authorizes nothing, which the next visit proves.
    await keepPage.goto(`${BASE_URL}/keep`);
    await expect(keepPage.getByText(/This keep link has expired or was already used/)).toBeVisible();
    const child = page.frames().find(f => f.url().includes("/embed/zoom"))!;
    await child.goto(child.url());
    await expect(frame.getByRole("button", { name: ZOOM_KEEP_ACTION, exact: true })).toHaveCount(0);
  } finally {
    for (const id of ownedRooms) await remove("rooms", `id=eq.${id}`);
    await actor.cleanup();
  }
});
