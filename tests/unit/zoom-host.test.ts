import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const state = vi.hoisted(() => ({
  cookie: "", surface: "zoom", origin: "https://askone.test", ip: "203.0.113.4",
  workspace: { id: "", hash: "" }, room: { id: "", code: "ABC234", name: "Q&A, 14:05", status: "open" },
  retained: [] as { id: string; status: string; opened_at: string | null; closed_at: string | null }[],
  cookieReads: [] as string[], cookieWrites: [] as { name: string; value: string; options: Record<string, unknown> }[], queries: [] as { table: string; filters: Record<string, unknown> }[],
  rpc: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({
  headers: async () => new Headers({ "x-askone-zoom-host-surface": state.surface, host: "askone.test",
    origin: state.origin, "x-nf-client-connection-ip": state.ip }),
  cookies: async () => ({ get: (name: string) => {
    state.cookieReads.push(name); return { value: name === "askone_zoom_host" ? state.cookie : "irrelevant-member-or-visitor-cookie" };
  }, set: (name: string, value: string, options: Record<string, unknown>) => { state.cookieWrites.push({ name, value, options }); } }),
}));
vi.mock("@/lib/env", () => ({ env: () => ({ APP_URL: "https://askone.test",
  PARTICIPANT_COOKIE_SECRET: "unit-cookie-key-".repeat(4), API_TOKEN_PEPPER: "unit-pepper-".repeat(4) }) }));
vi.mock("@/lib/db", () => ({ db: () => ({ rpc: state.rpc, from: (table: string) => {
  const filters: Record<string, unknown> = {}; state.queries.push({ table, filters });
  const query = {
    select: () => query, eq: (key: string, value: unknown) => { filters[key] = value; return query; },
    order: () => query, limit: () => query, maybeSingle: async () => {
      if (table === "workspaces") return { data: filters.zoom_user_hash === state.workspace.hash ? { id: state.workspace.id } : null, error: null };
      return { data: filters.workspace_id === state.workspace.id && filters.code === state.room.code ? state.room : null, error: null };
    },
    then: (resolve: (value: unknown) => void) => resolve({ error: null, count: 1, data: table === "questions" ? [
      { id: "question-id", body: "<script>plain text</script>", participants: { display_name: "Name" },
        ai_model: "private-model", ai_probability: 0.61, participant_id: "private-participant" },
    ] : table === "rooms" && filters.workspace_id === state.workspace.id ? state.retained : [] }),
  }; return query;
} }) }));
import { hashZoomUser, readZoomHostCookie, signZoomHostCookie } from "@/lib/zoom-host-crypto";
import { closeZoomRoom, currentZoomHost, issueZoomKeepTicket, moderateZoomQuestion, requireZoomHost, startZoomRoom, zoomHostPanel, zoomRetainedRoomCount,
  ZoomHostRequired, ZoomResourceNotFound, ZoomStartIpUnavailable } from "@/lib/zoom-host";
import { CrossOrigin } from "@/lib/request";
import { ZOOM_TEST_HOST_UID } from "@/lib/zoom-policy";

const key = "unit-cookie-key-".repeat(4), pepper = "unit-pepper-".repeat(4);
beforeEach(() => {
  state.cookieWrites = [];
  vi.stubEnv("ZOOM_CLIENT_SECRET", "fixed-test-secret");
  vi.stubEnv("ZOOM_TEST_HOST_ENABLED", "0");
  state.workspace = { id: randomUUID(), hash: hashZoomUser("user-a", pepper) };
  state.room = { id: randomUUID(), code: "ABC234", name: "Q&A, 14:05", status: "open" };
  state.cookie = signZoomHostCookie(state.workspace.hash, key);
  state.surface = "zoom"; state.origin = "https://askone.test"; state.ip = "203.0.113.4";
  state.cookieReads = []; state.queries = []; state.rpc.mockReset();
  state.retained = [];
  state.rpc.mockResolvedValue({ data: null, error: null });
});
afterEach(() => vi.unstubAllEnvs());

// Real request authorization, origin, validation, crypto and DTO code. Next
// incoming values and the database are faked; SQL scope/races are integration.
describe("Zoom host server boundary", () => {
  it("admits the enabled static host without a Zoom secret through the ordinary workspace boundary", async () => {
    vi.stubEnv("ZOOM_TEST_HOST_ENABLED", "1"); vi.stubEnv("ZOOM_CLIENT_SECRET", "");
    state.workspace.hash = hashZoomUser(ZOOM_TEST_HOST_UID, pepper);
    state.cookie = signZoomHostCookie(state.workspace.hash, key);
    expect(await requireZoomHost("ABC234")).toMatchObject({ userHash: state.workspace.hash, workspaceId: state.workspace.id, room: state.room });
    expect(state.cookieReads).toEqual(["askone_zoom_host"]);
    expect(state.queries[0]).toEqual({ table: "workspaces", filters: { kind: "zoom", zoom_user_hash: state.workspace.hash } });
  });
  it("rejects an existing test cookie when the flag is off, even with a real Zoom secret", async () => {
    state.cookie = signZoomHostCookie(hashZoomUser(ZOOM_TEST_HOST_UID, pepper), key);
    expect(await currentZoomHost()).toBeNull();
    expect(state.queries).toEqual([]);
  });
  it("does not enable real-user cookies when only the test flag is on", async () => {
    vi.stubEnv("ZOOM_TEST_HOST_ENABLED", "1"); vi.stubEnv("ZOOM_CLIENT_SECRET", "");
    expect(await currentZoomHost()).toBeNull();
    expect(state.queries).toEqual([]);
  });
  it("refuses the enabled static host outside its Zoom surface", async () => {
    vi.stubEnv("ZOOM_TEST_HOST_ENABLED", "1");
    state.cookie = signZoomHostCookie(hashZoomUser(ZOOM_TEST_HOST_UID, pepper), key);
    for (const surface of ["web", "room", "meet", "embed", ""]) {
      state.surface = surface;
      expect(await currentZoomHost()).toBeNull();
    }
    expect(state.cookieReads).toEqual([]); expect(state.queries).toEqual([]);
  });
  it("reads only the host cookie and scopes every lookup to its hash/workspace", async () => {
    expect(await requireZoomHost(" abc234 ")).toMatchObject({ userHash: state.workspace.hash, workspaceId: state.workspace.id, room: state.room });
    expect(state.cookieReads).toEqual(["askone_zoom_host"]);
    expect(state.queries).toEqual([
      { table: "workspaces", filters: { kind: "zoom", zoom_user_hash: state.workspace.hash } },
      { table: "rooms", filters: { code: "ABC234", workspace_id: state.workspace.id } },
    ]);
  });
  it("gives an authenticated new Zoom user a credential without creating a workspace", async () => {
    state.cookie = signZoomHostCookie(hashZoomUser("new-user", pepper), key);
    expect(await requireZoomHost()).toMatchObject({ workspaceId: null });
    expect(state.rpc).not.toHaveBeenCalled();
  });
  it("refuses foreign and missing room codes identically", async () => {
    state.cookie = signZoomHostCookie(hashZoomUser("user-b", pepper), key);
    for (const code of ["ABC234", "ZZZ999"]) await expect(requireZoomHost(code)).rejects.toThrow(ZoomResourceNotFound);
    await expect(closeZoomRoom("ABC234")).rejects.toThrow(ZoomResourceNotFound);
    expect(state.rpc).not.toHaveBeenCalled();
  });
  it("refuses forged/expired cookies before any database lookup", async () => {
    for (const invalid of ["forged", signZoomHostCookie(state.workspace.hash, key, Date.now() - 21_601_000)]) {
      state.cookie = invalid;
      expect(await currentZoomHost()).toBeNull();
      await expect(requireZoomHost()).rejects.toThrow(ZoomHostRequired);
    }
    expect(state.queries).toEqual([]);
  });
  it("ignores the credential outside the Zoom surface or with the feature off", async () => {
    for (const surface of ["meet", "web", "room", "embed", ""]) { state.surface = surface; expect(await currentZoomHost()).toBeNull(); }
    state.surface = "zoom"; vi.stubEnv("ZOOM_CLIENT_SECRET", ""); expect(await currentZoomHost()).toBeNull();
    expect(state.cookieReads).toEqual([]); expect(state.queries).toEqual([]);
  });
  it("checks Origin before every mutation", async () => {
    state.origin = "https://foreign.test";
    for (const operation of [() => startZoomRoom({ requestId: randomUUID(), localTime: "14:05" }),
      () => closeZoomRoom("ABC234"), () => moderateZoomQuestion("ABC234", randomUUID(), true), () => issueZoomKeepTicket("ABC234"), () => issueZoomKeepTicket()]) {
      await expect(operation()).rejects.toThrow(CrossOrigin);
    }
    expect(state.rpc).not.toHaveBeenCalled(); expect(state.queries).toEqual([]);
  });
  it("passes hash-only start counters, validates the local clock and strips internal RPC fields", async () => {
    const requestId = randomUUID();
    state.rpc.mockResolvedValue({ data: { kind: "started", room: { ...state.room, workspace_id: state.workspace.id, ai_model: "private" } }, error: null });
    expect(await startZoomRoom({ requestId, localTime: "14:05" })).toEqual({ kind: "started", room: state.room });
    const args = state.rpc.mock.calls[0][1];
    expect(args.p_user_hash).toBe(state.workspace.hash); expect(args.p_request_id).toBe(requestId);
    expect(args.p_ip_day_hash).toMatch(/^[0-9a-f]{64}$/); expect(args.p_user_day_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(args)).not.toContain(state.ip);
    for (const localTime of ["24:00", "14:60", "<script>", "1:01"]) {
      await expect(startZoomRoom({ requestId, localTime })).rejects.toThrow();
    }
    expect(state.rpc).toHaveBeenCalledTimes(1);
  });
  it("re-signs the host cookie for the verified user only when a room actually starts", async () => {
    state.rpc.mockResolvedValueOnce({ data: { kind: "confirmation", room: { id: randomUUID(), code: "ABC234", name: "Q&A, 14:05", questionCount: 2 } }, error: null });
    await startZoomRoom({ requestId: randomUUID(), localTime: "14:05" });
    expect(state.cookieWrites).toEqual([]);
    state.rpc.mockResolvedValueOnce({ data: { kind: "started", room: state.room }, error: null });
    await startZoomRoom({ requestId: randomUUID(), localTime: "14:05" });
    expect(state.cookieWrites).toHaveLength(1);
    const [write] = state.cookieWrites;
    expect(write.name).toBe("askone_zoom_host");
    expect(readZoomHostCookie(write.value, "unit-cookie-key-".repeat(4))?.userHash).toBe(state.workspace.hash);
    expect(write.options).toMatchObject({ httpOnly: true, secure: true, sameSite: "none", partitioned: true, path: "/embed/zoom" });
  });
  it("fails closed when the deployed host supplies no usable connection IP", async () => {
    state.ip = "";
    await expect(startZoomRoom({ requestId: randomUUID(), localTime: "14:05" })).rejects.toThrow(ZoomStartIpUnavailable);
    expect(state.rpc).not.toHaveBeenCalled();
  });
  it("returns structured daily retry information without accepting client caps or mode", async () => {
    state.rpc.mockResolvedValue({ data: { kind: "limited", limit: "ip", retryAfter: 60 }, error: null });
    expect(await startZoomRoom({ requestId: randomUUID(), localTime: "14:05" })).toEqual({ kind: "limited", limit: "ip", retryAfter: 60 });
    await expect(startZoomRoom({ requestId: randomUUID(), localTime: "14:05", participantCap: 1000 } as never)).rejects.toThrow();
    await expect(startZoomRoom({ requestId: randomUUID(), localTime: "14:05", moderation: "none" } as never)).rejects.toThrow();
  });
  it("bounds the waiting list and projects plain text without model metadata or participant handles", async () => {
    const questionId = randomUUID();
    state.rpc.mockResolvedValue({ data: { room: { ...state.room, questionCount: 1 }, waitingCount: 1,
      waiting: [{ id: questionId, text: "<script>plain text</script>", byName: "Name", ai_model: "private-model", participant_id: "private-participant" }] }, error: null });
    const panel = await zoomHostPanel("ABC234");
    expect(panel.waiting).toEqual([{ id: questionId, text: "<script>plain text</script>", byName: "Name" }]);
    expect(JSON.stringify(panel)).not.toContain("private-");
    expect(state.rpc).toHaveBeenCalledWith("zoom_host_panel", { p_user_hash: state.workspace.hash, p_code: state.room.code });
    state.rpc.mockResolvedValue({ data: { ...panel, waiting: Array(11).fill(panel.waiting[0]) }, error: null });
    await expect(zoomHostPanel("ABC234")).rejects.toThrow();
  });
  it("refuses a private read when a keep occurs after the preliminary lookup", async () => {
    state.rpc.mockResolvedValue({ data: null, error: null });
    await expect(zoomHostPanel("ABC234")).rejects.toThrow(ZoomResourceNotFound);
  });
  it("binds close/moderation/ticket operations to the authorized room", async () => {
    const questionId = randomUUID();
    await closeZoomRoom("ABC234"); await moderateZoomQuestion("ABC234", questionId, false);
    expect(state.rpc.mock.calls[0]).toEqual(["close_zoom_room", { p_user_hash: state.workspace.hash, p_room_id: state.room.id }]);
    expect(state.rpc.mock.calls[1]).toEqual(["moderate_zoom_question", { p_user_hash: state.workspace.hash, p_room_id: state.room.id,
      p_question_id: questionId, p_approve: false }]);
    state.rpc.mockResolvedValue({ data: { expires_at: "2026-10-01T13:00:00Z" }, error: null });
    const ticket = await issueZoomKeepTicket("ABC234");
    expect(ticket.ticket).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const args = state.rpc.mock.calls.at(-1)![1]; expect(args.p_ticket_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(args)).not.toContain(ticket.ticket);
  });
  it("keeps closed rooms discoverable in a later meeting and chooses a surviving owned room for the workspace ticket", async () => {
    const ago = (hours: number) => new Date(Date.now() - hours * 3_600_000).toISOString();
    state.retained = [
      { id: randomUUID(), status: "closed", opened_at: ago(190), closed_at: ago(169) },
      { id: state.room.id, status: "closed", opened_at: ago(26), closed_at: ago(24) },
      // Past its close (48 h) plus retention (7 d): 216 h.
      { id: randomUUID(), status: "open", opened_at: ago(230), closed_at: null },
    ];
    expect(await zoomRetainedRoomCount()).toBe(1);
    state.rpc.mockResolvedValue({ data: { expires_at: "2026-10-01T13:00:00Z" }, error: null });
    const ticket = await issueZoomKeepTicket();
    expect(ticket.ticket).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(state.queries.filter(q => q.table === "rooms").every(q => q.filters.workspace_id === state.workspace.id)).toBe(true);
    expect(state.rpc.mock.calls[0]).toEqual(["issue_zoom_keep_ticket", {
      p_user_hash: state.workspace.hash, p_room_id: state.room.id, p_ticket_hash: expect.stringMatching(/^[0-9a-f]{64}$/),
    }]);
    state.cookie = signZoomHostCookie(hashZoomUser("user-b", pepper), key);
    expect(await zoomRetainedRoomCount()).toBe(0);
    await expect(issueZoomKeepTicket()).rejects.toThrow(ZoomResourceNotFound);
    expect(state.rpc).toHaveBeenCalledTimes(1);
  });
  it("offers no ticket when every room is already outside retention", async () => {
    state.retained = [{ id: randomUUID(), status: "closed", opened_at: null,
      closed_at: new Date(Date.now() - 8 * 86_400_000).toISOString() }];
    expect(await zoomRetainedRoomCount()).toBe(0);
    await expect(issueZoomKeepTicket()).rejects.toThrow(ZoomResourceNotFound);
    expect(state.rpc).not.toHaveBeenCalled();
  });
});
