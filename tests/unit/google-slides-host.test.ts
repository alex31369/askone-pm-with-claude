import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Row = Record<string, unknown>;
type Query = { table: string; columns: string; filters: Record<string, unknown>; orders: { column: string; ascending: boolean }[] };
const state = vi.hoisted(() => ({ rows: {} as Record<string, Row[]>, queries: [] as Query[], rpc: vi.fn(),
  surface: "zoom", cookie: "", cookieWrites: [] as { name: string; value: string; options: Record<string, unknown> }[] }));
vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({
  headers: async () => new Headers({ "x-askone-zoom-host-surface": state.surface, origin: "https://askone.test", host: "askone.test" }),
  cookies: async () => ({ get: (name: string) => name === "askone_zoom_host" && state.cookie ? { value: state.cookie } : undefined,
    set: (name: string, value: string, options: Record<string, unknown>) => {
      state.cookie = value; state.cookieWrites.push({ name, value, options });
    } }),
}));
vi.mock("@/lib/env", () => ({ env: () => ({ APP_URL: "https://askone.test", GOOGLE_OAUTH_CLIENT_ID: "",
  GOOGLE_SLIDES_OAUTH_CLIENT_ID: "slides-addon.apps.googleusercontent.com",
  GOOGLE_SLIDES_SERVICE_ACCOUNT_EMAIL: "deployment@example.iam.gserviceaccount.com",
  PARTICIPANT_COOKIE_SECRET: "slides-host-unit-cookie-".repeat(3), API_TOKEN_PEPPER: "slides-host-unit-pepper-".repeat(3) }) }));
vi.mock("@/lib/db", () => ({ db: () => ({ rpc: state.rpc, from: (table: string) => {
  const captured: Query = { table, columns: "", filters: {}, orders: [] }; state.queries.push(captured);
  const result = () => {
    const rows = (state.rows[table] ?? []).filter(row => Object.entries(captured.filters).every(([key, value]) => row[key] === value));
    rows.sort((left, right) => {
      for (const { column, ascending } of captured.orders) {
        const order = String(left[column] ?? "").localeCompare(String(right[column] ?? ""));
        if (order) return ascending ? order : -order;
      }
      return 0;
    });
    return { data: rows, error: null };
  };
  const query = { select: (columns: string) => { captured.columns = columns; return query; },
    eq: (key: string, value: unknown) => { captured.filters[key] = value; return query; },
    order: (column: string, options?: { ascending?: boolean }) => {
      captured.orders.push({ column, ascending: options?.ascending ?? true }); return query;
    },
    maybeSingle: async () => ({ data: result().data[0] ?? null, error: null }),
    then: (resolve: (value: unknown) => void) => resolve(result()),
  };
  return query;
} }) }));
import { anonymousHostRooms, anonymousHostRoom, closeAnonymousRoom, issueKeepTicketFor, issueHostHandoffFor,
  currentZoomHost, redeemZoomHostHandoff, ZoomResourceNotFound } from "@/lib/zoom-host";
import { hashZoomHandoffTicket, hashZoomKeepTicket, hashZoomUser, readZoomHostCookie } from "@/lib/zoom-host-crypto";
import { ZOOM_TEST_HOST_UID } from "@/lib/zoom-policy";

// Real ownership resolution, DTOs, retention, request checks, ticket hashing
// and host cookies. The database is an in-memory query/RPC seam; Next's request
// plumbing/configuration are fixtures. No SQL race or DB constraint is claimed.
const NOW = Date.parse("2026-11-03T12:00:00Z");
const pepper = "slides-host-unit-pepper-".repeat(3), cookieKey = "slides-host-unit-cookie-".repeat(3);
const owner = { id: randomUUID(), kind: "zoom", zoom_user_hash: hashZoomUser("google:owner", pepper) };
const foreign = { id: randomUUID(), kind: "zoom", zoom_user_hash: hashZoomUser("google:foreign", pepper) };
const ago = (hours: number) => new Date(NOW - hours * 3600_000).toISOString();
function room(code: string, override: Row = {}): Row {
  return { id: randomUUID(), code, name: `Q&A ${code}`, workspace_id: owner.id, status: "open",
    opened_at: ago(1), closed_at: null, questions: [{ count: 3, body: "PRIVATE_QUESTION" }],
    host_note: "PRIVATE_NOTE", participant_id: "PRIVATE_PARTICIPANT", ai_model: "PRIVATE_MODEL", ...override };
}
beforeEach(() => {
  vi.useFakeTimers(); vi.setSystemTime(NOW);
  vi.stubEnv("ZOOM_CLIENT_SECRET", ""); vi.stubEnv("ZOOM_TEST_HOST_ENABLED", "0");
  vi.stubEnv("GOOGLE_SLIDES_OAUTH_CLIENT_ID", "slides-addon.apps.googleusercontent.com");
  vi.stubEnv("GOOGLE_SLIDES_SERVICE_ACCOUNT_EMAIL", "deployment@example.iam.gserviceaccount.com");
  state.rows = { workspaces: [{ ...owner }, { ...foreign }], rooms: [room("ABC234"), room("XYZ678", { workspace_id: foreign.id })] };
  state.queries = []; state.cookieWrites = []; state.cookie = ""; state.surface = "zoom";
  state.rpc.mockReset(); state.rpc.mockResolvedValue({ data: null, error: null });
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); });

describe("Slides hash-owned room helpers", () => {
  it("resolves only the verified hash's workspace and returns count-only room summaries", async () => {
    const result = await anonymousHostRooms(owner.zoom_user_hash);
    expect(result).toEqual({ workspaceId: owner.id, rooms: [{ id: state.rows.rooms[0].id,
      code: "ABC234", name: "Q&A ABC234", status: "open", questionCount: 3 }] });
    expect(state.queries).toEqual([
      { table: "workspaces", columns: "id", filters: { kind: "zoom", zoom_user_hash: owner.zoom_user_hash }, orders: [] },
      { table: "rooms", columns: "id,code,name,status,opened_at,closed_at,questions(count)", filters: { workspace_id: owner.id },
        orders: [{ column: "opened_at", ascending: false }, { column: "id", ascending: true }] },
    ]);
    expect(JSON.stringify(result)).not.toMatch(/PRIVATE_|questions|workspace_id|zoom_user_hash|opened_at|closed_at/);
    expect(state.rpc).not.toHaveBeenCalled();
  });

  it("creates no workspace and reads no rooms for a previously unseen hash", async () => {
    expect(await anonymousHostRooms(hashZoomUser("google:new-host", pepper))).toEqual({ workspaceId: null, rooms: [] });
    expect(state.queries.map(query => query.table)).toEqual(["workspaces"]);
    expect(state.rpc).not.toHaveBeenCalled();
  });

  it("gives foreign, missing, expired and prepared room codes the same refusal before a write", async () => {
    state.rows.rooms.push(room("OLD234", { status: "closed", opened_at: ago(200), closed_at: ago(169) }),
      room("PRE234", { status: "prepared" }));
    for (const code of ["XYZ678", "ZZZ999", "OLD234", "PRE234"]) {
      for (const action of [() => anonymousHostRoom(owner.zoom_user_hash, code), () => closeAnonymousRoom(owner.zoom_user_hash, code)]) {
        await expect(action(), code).rejects.toMatchObject({ constructor: ZoomResourceNotFound, message: "room_not_found" });
      }
    }
    expect(state.rpc).not.toHaveBeenCalled();
    expect(await anonymousHostRoom(owner.zoom_user_hash, " abc234 ")).toMatchObject({ code: "ABC234" });
  });

  it("reflects scheduled closure at exactly 48 hours while retaining the room for seven more days", async () => {
    state.rows.rooms = [
      room("END234", { opened_at: ago(216) }), // close + retention ended exactly now
      room("OLD234", { status: "closed", opened_at: ago(200), closed_at: ago(168) }),
      room("PRE234", { status: "prepared" }),
      room("BAD234", { opened_at: null }),
      room("LIV234", { opened_at: ago(47.99), questions: [] }),
      room("EXP234", { opened_at: ago(48) }),
      room("CLS234", { status: "closed", opened_at: ago(80), closed_at: ago(1) }),
    ];
    const { rooms } = await anonymousHostRooms(owner.zoom_user_hash);
    expect(rooms.map(({ code, status, questionCount }) => ({ code, status, questionCount }))).toEqual([
      { code: "LIV234", status: "open", questionCount: 0 },
      { code: "EXP234", status: "closed", questionCount: 3 },
      { code: "CLS234", status: "closed", questionCount: 3 },
    ]);
  });

  it("binds close to the server-resolved room and passes the verified hash for SQL to recheck", async () => {
    await closeAnonymousRoom(owner.zoom_user_hash, "ABC234");
    expect(state.rpc).toHaveBeenCalledExactlyOnceWith("close_zoom_room", { p_user_hash: owner.zoom_user_hash, p_room_id: state.rows.rooms[0].id });
    // A transfer between the read and write is denied by SQL; the app must
    // preserve that denial instead of reporting success from its earlier read.
    state.rpc.mockResolvedValue({ data: null, error: { code: "PT404", message: "room_not_found" } });
    await expect(closeAnonymousRoom(owner.zoom_user_hash, "ABC234")).rejects.toBeInstanceOf(ZoomResourceNotFound);
  });

  it("chooses the newest retained owned room for whole-workspace Keep and sends only the ticket hash to SQL", async () => {
    const retained = room("KEP234", { opened_at: ago(26), status: "closed", closed_at: ago(24) });
    state.rows.rooms = [room("OLD234", { status: "closed", opened_at: ago(200), closed_at: ago(169) }), retained,
      room("XYZ678", { workspace_id: foreign.id, opened_at: ago(0.1) })];
    state.rpc.mockResolvedValue({ data: { expires_at: new Date(NOW + 3600_000).toISOString() }, error: null });
    const issued = await issueKeepTicketFor(owner.zoom_user_hash);
    expect(issued.ticket).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(state.rpc).toHaveBeenCalledExactlyOnceWith("issue_zoom_keep_ticket", {
      p_user_hash: owner.zoom_user_hash, p_room_id: retained.id, p_ticket_hash: hashZoomKeepTicket(issued.ticket),
    });
    expect(JSON.stringify(state.rpc.mock.calls)).not.toContain(issued.ticket);
    state.rpc.mockResolvedValue({ data: null, error: { code: "PT404", message: "room_not_found" } });
    await expect(issueKeepTicketFor(owner.zoom_user_hash)).rejects.toBeInstanceOf(ZoomResourceNotFound);
  });

  it("offers no Keep ticket after retention or for an unrecognized owner", async () => {
    state.rows.rooms = [room("OLD234", { status: "closed", opened_at: ago(200), closed_at: ago(169) })];
    await expect(issueKeepTicketFor(owner.zoom_user_hash)).rejects.toBeInstanceOf(ZoomResourceNotFound);
    await expect(issueKeepTicketFor(hashZoomUser("google:missing", pepper))).rejects.toBeInstanceOf(ZoomResourceNotFound);
    expect(state.rpc).not.toHaveBeenCalled();
  });
});

describe("Slides-only host control handoff", () => {
  it("issues a hash-only link, redeems it and recognizes its cookie with Meet and Zoom disabled", async () => {
    state.rpc.mockResolvedValueOnce({ data: { expires_at: new Date(NOW + 600_000).toISOString() }, error: null });
    const issued = await issueHostHandoffFor(owner.zoom_user_hash);
    expect(state.rpc).toHaveBeenCalledWith("issue_zoom_host_handoff", { p_user_hash: owner.zoom_user_hash,
      p_ticket_hash: hashZoomHandoffTicket(issued.ticket) });
    state.rpc.mockResolvedValueOnce({ data: { userHash: owner.zoom_user_hash, openRoomCode: "ABC234" }, error: null });
    expect(await redeemZoomHostHandoff(issued.ticket)).toEqual({ openRoomCode: "ABC234" });
    expect(state.cookieWrites).toHaveLength(1);
    expect(state.cookieWrites[0]).toMatchObject({ name: "askone_zoom_host", options: { path: "/embed/zoom", httpOnly: true,
      secure: true, partitioned: true, sameSite: "none" } });
    expect(readZoomHostCookie(state.cookie, cookieKey)?.userHash).toBe(owner.zoom_user_hash);
    expect(await currentZoomHost()).toEqual({ userHash: owner.zoom_user_hash, workspaceId: owner.id });
    vi.stubEnv("GOOGLE_SLIDES_OAUTH_CLIENT_ID", "");
    expect(await currentZoomHost()).toBeNull();
    expect(await redeemZoomHostHandoff(issued.ticket)).toBeNull();
    expect(state.rpc).toHaveBeenCalledTimes(2);
  });

  it("keeps the explicitly disabled test identity disabled when Slides is configured", async () => {
    const ticket = Buffer.alloc(32, 4).toString("base64url");
    state.rpc.mockResolvedValue({ data: { userHash: hashZoomUser(ZOOM_TEST_HOST_UID, pepper), openRoomCode: null }, error: null });
    expect(await redeemZoomHostHandoff(ticket)).toBeNull();
    expect(state.cookieWrites).toEqual([]);
  });
});
