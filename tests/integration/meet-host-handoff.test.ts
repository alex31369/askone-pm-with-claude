import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { REASON_TO_SKIP, SERVER, dropWorkspaces, fakeHash } from "./support/project";

const request = vi.hoisted(() => ({ surface: "meet", cookies: new Map<string, string>(), set: [] as { name: string; value: string }[] }));
vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({
  headers: async () => new Headers({ "x-askone-zoom-host-surface": request.surface, origin: "https://askone.test", host: "askone.test" }),
  cookies: async () => ({ get: (name: string) => request.cookies.has(name) ? { value: request.cookies.get(name)! } : undefined,
    set: (name: string, value: string) => { request.set.push({ name, value }); } }),
}));
vi.mock("@/lib/db", () => ({ db: () => SERVER }));
vi.mock("@/lib/env", () => ({ env: () => ({ APP_URL: "https://askone.test", GOOGLE_OAUTH_CLIENT_ID: "client.apps.googleusercontent.com",
  PARTICIPANT_COOKIE_SECRET: "meet-handoff-cookie-key-".repeat(3), API_TOKEN_PEPPER: "meet-handoff-pepper-".repeat(3) }) }));
import { issueZoomHostHandoff, redeemZoomHostHandoff, requireZoomHost } from "@/lib/zoom-host";
import { hashZoomUser, readZoomHostCookie, signZoomHostCookie } from "@/lib/zoom-host-crypto";
import { newRoomCode } from "@/lib/room-code";

/* The admin link in Google Meet (owner, `2026-10-06`: "move it to the bottom
 * in both Zoom and Google Meet"). It needed no new backend: the Server Action
 * posts to `/embed/meet`, so the proxy names the Meet surface and
 * `requireZoomHost` reads the Meet credential; `/h` then signs the second
 * browser in as the same host on the Zoom surface — the one a pasted link can
 * open, exactly as for a ChatGPT host. This proves that path end to end with
 * only Meet configured (no Zoom secret), which is the deployment it runs in.
 *
 * Real dev Postgres: the room, the hashed handoff row and its single-use
 * delete. Fake: the Next request (surface header, cookie jar). */
const cookieKey = "meet-handoff-cookie-key-".repeat(3), pepper = "meet-handoff-pepper-".repeat(3);

describe.skipIf(REASON_TO_SKIP)("the admin link for a Google Meet host", () => {
  const workspaces: string[] = [], starts: string[] = [];
  beforeAll(() => { vi.stubEnv("ZOOM_CLIENT_SECRET", ""); vi.stubEnv("ZOOM_TEST_HOST_ENABLED", "0"); });
  afterAll(async () => {
    vi.unstubAllEnvs();
    if (starts.length) expect((await SERVER.from("zoom_start_usage").delete().in("request_id", starts)).error).toBeNull();
    await dropWorkspaces(workspaces);
  });
  beforeEach(() => { request.surface = "meet"; request.cookies.clear(); request.set = []; });

  async function meetHostWithRoom(sub: string) {
    const userHash = hashZoomUser(`google:${sub}`, pepper);
    const requestId = randomUUID(); starts.push(requestId);
    const started = await SERVER.rpc("start_zoom_room", { p_user_hash: userHash, p_user_day_hash: fakeHash(), p_ip_day_hash: fakeHash(),
      p_day: new Date().toISOString().slice(0, 10), p_code: newRoomCode(), p_local_time: "14:05", p_request_id: requestId });
    expect(started.error).toBeNull();
    const room = (started.data as { kind: string; room: { code: string; workspace_id: string } }).room;
    workspaces.push(room.workspace_id);
    request.cookies.set("askone_meet_host", signZoomHostCookie(userHash, cookieKey, Date.now(), "meet"));
    return { userHash, room };
  }

  it("issues from the Meet panel and opens that host's room on another browser, once", async () => {
    const { userHash, room } = await meetHostWithRoom(`handoff-${randomUUID()}`);
    const { ticket } = await issueZoomHostHandoff();
    expect(await redeemZoomHostHandoff(ticket)).toEqual({ openRoomCode: room.code });
    const written = request.set.find(cookie => cookie.name === "askone_zoom_host");
    expect(readZoomHostCookie(written?.value, cookieKey)?.userHash).toBe(userHash);
    // That browser is now this host on the Zoom surface, where `/h` sends it,
    // and owns exactly this room there.
    request.cookies.clear(); request.cookies.set("askone_zoom_host", written!.value); request.surface = "zoom";
    expect(await requireZoomHost(room.code)).toMatchObject({ userHash, room: { code: room.code } });
    // Single use, as in Zoom.
    expect(await redeemZoomHostHandoff(ticket)).toBeNull();
  });

  it("issues nothing without the Meet credential, and nothing for a Meet host off the Meet surface", async () => {
    await meetHostWithRoom(`handoff-${randomUUID()}`);
    request.surface = "zoom"; // the Meet cookie is not read on the Zoom surface
    await expect(issueZoomHostHandoff()).rejects.toThrow("zoom_host_required");
    request.surface = "meet"; request.cookies.clear();
    await expect(issueZoomHostHandoff()).rejects.toThrow("zoom_host_required");
  });
});
