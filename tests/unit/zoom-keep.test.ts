import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Caller, WorkspaceRef } from "@/lib/authz";
const state = vi.hoisted(() => ({
  caller: null as Caller | null, workspace: null as WorkspaceRef | null,
  origin: "https://askone.test", limit: 1, openCount: 0,
  source: "zoom-source", ticketExists: true,
  rooms: [] as { code: string; status: string; opened_at: string | null; closed_at: string | null }[],
  queries: [] as { table: string; filters: Record<string, unknown>; head: boolean }[],
  currentCaller: vi.fn(), rpc: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({
  headers: async () => new Headers({ origin: state.origin, host: "askone.test" }),
  cookies: async () => { throw new Error("member keep must not read a Zoom/visitor cookie"); },
}));
vi.mock("@/lib/env", () => ({ env: () => ({ APP_URL: "https://askone.test" }) }));
vi.mock("@/lib/session", () => ({ currentCaller: state.currentCaller,
  currentEntitlements: async () => ({ openRoomLimit: state.limit }) }));
vi.mock("@/lib/rooms", () => ({ callerWorkspace: async () => state.workspace }));
vi.mock("@/lib/db", () => ({ db: () => ({ rpc: state.rpc, from: (table: string) => {
  const entry = { table, filters: {} as Record<string, unknown>, head: false }; state.queries.push(entry);
  const query = {
    select: (_columns: string, options?: { head?: boolean }) => { entry.head = !!options?.head; return query; },
    eq: (key: string, value: unknown) => { entry.filters[key] = value; return query; },
    gt: (key: string, value: unknown) => { entry.filters[`${key}>`] = value; return query; },
    order: () => query,
    maybeSingle: async () => ({ error: null, data: state.ticketExists ? { workspace_id: state.source } : null }),
    then: (resolve: (value: unknown) => void) => resolve({ error: null,
      data: entry.head ? null : state.rooms.map(r => ({ name: "Q&A, 14:05", questionTotals: [{ count: 2 }], ...r })),
      count: entry.head ? state.openCount : null }),
  }; return query;
} }) }));
import { NotAllowed } from "@/lib/authz";
import { CrossOrigin } from "@/lib/request";
import { hashZoomKeepTicket, mintZoomKeepTicket } from "@/lib/zoom-host-crypto";
import { keepZoomRooms, previewZoomKeep, ZoomKeepSignInRequired, ZoomKeepTargetChanged, ZoomKeepUnavailable } from "@/lib/zoom-keep";

// Real member permission, same-origin, ticket hashing, DTO and preview rules.
// Fake verified Clerk caller/entitlement and database; SQL move/races are real
// integration tests. Reading either anonymous credential makes this test fail.
beforeEach(() => {
  vi.useFakeTimers(); vi.setSystemTime(new Date("2026-10-01T12:00:00Z"));
  state.caller = { userId: "user-1", orgId: "org-1", orgRole: "org:admin" };
  state.workspace = { id: "member-target", kind: "organization", clerk_org_id: "org-1" };
  state.currentCaller.mockReset(); state.currentCaller.mockImplementation(async () => state.caller);
  state.origin = "https://askone.test"; state.limit = 1; state.openCount = 0;
  state.ticketExists = true; state.rooms = []; state.queries = [];
  state.rpc.mockReset(); state.rpc.mockResolvedValue({ data: { moved: 1, closedCode: null }, error: null });
});
afterEach(() => vi.useRealTimers());
const ago = (hours: number) => new Date(Date.now() - hours * 3_600_000).toISOString();

describe("the member keep boundary", () => {
  it("requires a verified caller with an active organization before any source lookup", async () => {
    const ticket = mintZoomKeepTicket();
    for (const caller of [null, { userId: "user-1", orgId: null, orgRole: null }]) {
      state.caller = caller;
      await expect(previewZoomKeep(ticket)).rejects.toThrow(ZoomKeepSignInRequired);
      await expect(keepZoomRooms(ticket)).rejects.toThrow(ZoomKeepSignInRequired);
    }
    state.caller = { userId: "user-1", orgId: "org-1", orgRole: "org:admin" }; state.workspace = null;
    await expect(keepZoomRooms(ticket)).rejects.toThrow(ZoomKeepSignInRequired);
    expect(state.queries).toEqual([]); expect(state.rpc).not.toHaveBeenCalled();
  });
  it("checks room:manage in the resolved active workspace, including preview", async () => {
    const ticket = mintZoomKeepTicket();
    state.caller!.orgRole = "org:moderator";
    await expect(previewZoomKeep(ticket)).rejects.toThrow(NotAllowed);
    await expect(keepZoomRooms(ticket)).rejects.toThrow(NotAllowed);
    state.caller!.orgRole = "org:admin";
    for (const workspace of [{ id: "other", kind: "organization", clerk_org_id: "org-other" },
      { id: "zoom", kind: "zoom", clerk_org_id: "org-1" }]) {
      state.workspace = workspace;
      await expect(keepZoomRooms(ticket)).rejects.toThrow(NotAllowed);
    }
    expect(state.queries).toEqual([]); expect(state.rpc).not.toHaveBeenCalled();
  });
  it("refuses a cross-origin mutation before authentication or database access", async () => {
    state.origin = "https://attacker.test";
    await expect(keepZoomRooms(mintZoomKeepTicket())).rejects.toThrow(CrossOrigin);
    expect(state.currentCaller).not.toHaveBeenCalled(); expect(state.rpc).not.toHaveBeenCalled();
  });
  it("sends only a ticket hash, authorized target and session-proved allowance to SQL", async () => {
    const ticket = mintZoomKeepTicket(); state.limit = 3;
    state.rpc.mockResolvedValue({ data: { moved: 2, closedCode: "ABC234", sourceHash: "private" }, error: null });
    expect(await keepZoomRooms(ticket)).toEqual({ moved: 2, closedCode: "ABC234" });
    expect(state.rpc).toHaveBeenCalledExactlyOnceWith("keep_zoom_rooms", {
      p_ticket_hash: hashZoomKeepTicket(ticket), p_workspace_id: "member-target", p_open_limit: 3,
    });
    expect(JSON.stringify(state.rpc.mock.calls)).not.toContain(ticket);
  });
  it("gives invalid, absent, expired or used tickets the same unavailable result", async () => {
    await expect(keepZoomRooms("forged")).rejects.toThrow(ZoomKeepUnavailable);
    expect(state.rpc).not.toHaveBeenCalled();
    state.ticketExists = false;
    await expect(previewZoomKeep(mintZoomKeepTicket())).rejects.toThrow(ZoomKeepUnavailable);
    expect(state.queries[0].filters["expires_at>"]).toBe(new Date().toISOString());
    state.rpc.mockResolvedValue({ data: null, error: { code: "PT404", message: "invalid_keep_ticket" } });
    await expect(keepZoomRooms(mintZoomKeepTicket())).rejects.toThrow(ZoomKeepUnavailable);
  });
  it("warns about closing the incoming open room at the target's session allowance", async () => {
    state.rooms = [{ code: "ABC234", status: "open", opened_at: ago(1), closed_at: null }];
    state.openCount = 1;
    expect(await previewZoomKeep(mintZoomKeepTicket())).toEqual({ roomCount: 1, openRoomCode: "ABC234", willCloseOpenRoom: true,
      rooms: [{ code: "ABC234", name: "Q&A, 14:05", questionCount: 2 }] });
    state.limit = 2;
    expect((await previewZoomKeep(mintZoomKeepTicket())).willCloseOpenRoom).toBe(false);
    expect(state.rpc).not.toHaveBeenCalled(); // GET preview never keeps/closes/expires.
    expect(state.queries[1]).toMatchObject({ table: "rooms", filters: { workspace_id: "zoom-source" } });
    expect(state.queries[2]).toMatchObject({ table: "rooms", head: true, filters: { workspace_id: "member-target", status: "open" } });
  });
  it("mirrors expiry without moving already-deleted rooms or offering a room past its 48-hour close as live", async () => {
    state.rooms = [
      { code: "ABC234", status: "open", opened_at: ago(73), closed_at: null },
      { code: "CDE234", status: "closed", opened_at: ago(24), closed_at: ago(10) },
      { code: "EFG234", status: "closed", opened_at: ago(200), closed_at: ago(170) },
      { code: "HJK234", status: "open", opened_at: ago(230), closed_at: null },
    ]; state.openCount = 1;
    expect(await previewZoomKeep(mintZoomKeepTicket())).toEqual({ roomCount: 2, openRoomCode: null, willCloseOpenRoom: false,
      rooms: ["ABC234", "CDE234"].map(code => ({ code, name: "Q&A, 14:05", questionCount: 2 })) });
    state.rooms = state.rooms.slice(2);
    await expect(previewZoomKeep(mintZoomKeepTicket())).rejects.toThrow(ZoomKeepUnavailable);
  });
  it("refuses a confirmation for the organization that was active before a switch", async () => {
    await expect(keepZoomRooms(mintZoomKeepTicket(), "a5eb56cb-2a8a-4d94-8f30-ae0dbd152de0"))
      .rejects.toThrow(ZoomKeepTargetChanged);
    expect(state.rpc).not.toHaveBeenCalled();
  });
});
