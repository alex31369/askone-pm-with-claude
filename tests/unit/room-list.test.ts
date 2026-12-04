import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Tables } from "@/lib/database.types";

// Real list construction and workspace authorization, with fake Supabase query
// results/session. Query assertions pin SQL scope, bounds and ordering; the
// integration suite owns transactional quota enforcement.
const mocks = vi.hoisted(() => ({ from: vi.fn(), caller: vi.fn(), entitlements: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ db: () => ({ from: mocks.from }) }));
vi.mock("@/lib/session", () => ({ currentCaller: mocks.caller, currentEntitlements: mocks.entitlements }));
vi.mock("@/lib/visitor", () => ({ visitorTokenHash: vi.fn() }));

import { listRooms } from "@/lib/rooms";
import { FREE } from "@/lib/plan";

const workspace = { id: "workspace-a", kind: "organization", clerk_org_id: "org-a" };
type Row = Tables<"rooms">;
function row(id: string, status: string, overrides: Partial<Row> = {}): Row {
  return {
    id, code: "ABC123", name: id, status, description: null, workspace_id: workspace.id,
    duplicated_from: null, branding_enabled: false, participant_cap: 100, moderation: "manual",
    ai_question_allowance: null, api_creation_payload: null, moderated: true, request_id: null,
    created_at: "2026-09-16T10:00:00Z", opened_at: status === "prepared" ? null : "2026-09-16T11:00:00Z",
    closed_at: status === "closed" ? "2026-09-16T12:00:00Z" : null,
    starts_at: null, starts_tz: null, purge_after: null, ...overrides,
  };
}
type QueryResult = { data: unknown; error: unknown; count?: number };
function query(result: () => QueryResult) {
  const operations: Array<[string, ...unknown[]]> = [];
  const builder = {
    operations,
    select: vi.fn((...args: unknown[]) => { operations.push(["select", ...args]); return builder; }),
    eq: vi.fn((...args: unknown[]) => { operations.push(["eq", ...args]); return builder; }),
    order: vi.fn((...args: unknown[]) => { operations.push(["order", ...args]); return builder; }),
    limit: vi.fn((...args: unknown[]) => { operations.push(["limit", ...args]); return builder; }),
    or: vi.fn((...args: unknown[]) => { operations.push(["or", ...args]); return builder; }),
    in: vi.fn((...args: unknown[]) => { operations.push(["in", ...args]); return builder; }),
    maybeSingle: vi.fn(() => Promise.resolve(result())),
    then: (resolve: (value: QueryResult) => unknown, reject?: (reason: unknown) => unknown) => Promise.resolve(result()).then(resolve, reject),
  };
  return builder;
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.caller.mockResolvedValue({ userId: "user-a", orgId: "org-a", orgRole: "org:admin" });
  mocks.entitlements.mockResolvedValue(FREE);
});

function database(open: Row[], prepared: Row[], closed: Row[], closedCount: number) {
  const roomQueries: ReturnType<typeof query>[] = [];
  const stats = query(() => ({ data: [...open, ...closed].map(r => ({ room_id: r.id, here_now: 2, joined_total: 4, question_count: 3, waiting_count: 1 })), error: null }));
  const workspaces = query(() => ({ data: workspace, error: null }));
  mocks.from.mockImplementation((table: string) => {
    if (table === "workspaces") return workspaces;
    if (table === "room_stats") return stats;
    if (table !== "rooms") throw new Error(`Unexpected table ${table}`);
    const rooms = query(() => {
      const isCount = rooms.operations.some(([method, , options]) => method === "select" && (options as { head?: boolean } | undefined)?.head);
      const status = rooms.operations.find(([method, field]) => method === "eq" && field === "status")?.[2];
      return { data: isCount ? null : status === "open" ? open : status === "prepared" ? prepared : closed, error: null, count: isCount ? closedCount : undefined };
    });
    roomQueries.push(rooms);
    return rooms;
  });
  return { roomQueries, stats, workspaces };
}

describe("dashboard room groups", () => {
  it("returns all three scoped groups and a total closed count independent of the history page", async () => {
    const dated = row("prepared-dated", "prepared", { starts_at: "2026-09-23T16:00:00Z", starts_tz: "Europe/Warsaw" });
    const undatedNew = row("prepared-new", "prepared", { created_at: "2026-09-16T12:00:00Z" });
    const undatedOld = row("prepared-old", "prepared");
    const history = Array.from({ length: 51 }, (_, n) => row(`closed-${51 - n}`, "closed"));
    const queries = database([row("open", "open")], [dated, undatedNew, undatedOld], history, 123);
    const result = await listRooms();
    expect(result?.open.map(r => r.id)).toEqual(["open"]);
    expect(result?.prepared.map(r => r.id)).toEqual(["prepared-dated", "prepared-new", "prepared-old"]);
    expect(result?.prepared[0]).toMatchObject({ status: "prepared", cap: null, here: 0, questionCount: 0, waiting: 0, joinedTotal: 0, openFor: null });
    expect(result?.closed).toHaveLength(50);
    expect(result?.closedCount).toBe(123);
    expect(result?.nextCursor).toBe(JSON.stringify({ closedAt: history[49].closed_at, id: history[49].id }));
    expect(queries.roomQueries).toHaveLength(4);
    for (const rooms of queries.roomQueries) expect(rooms.eq).toHaveBeenCalledWith("workspace_id", workspace.id);
    const preparedQuery = queries.roomQueries.find(q => q.operations.some(op => op[0] === "eq" && op[2] === "prepared"))!;
    expect(preparedQuery.order.mock.calls).toEqual([
      ["starts_at", { ascending: true, nullsFirst: false }],
      ["created_at", { ascending: false }], ["id", { ascending: false }],
    ]);
    expect(preparedQuery.limit).toHaveBeenCalledWith(20);
    const openQuery = queries.roomQueries.find(q => q.operations.some(op => op[0] === "eq" && op[2] === "open"))!;
    expect(openQuery.limit).toHaveBeenCalledWith(10);
    expect(queries.stats.in).toHaveBeenCalledWith("room_id", ["open", ...history.slice(0, 50).map(r => r.id)]);
  });

  it("applies the cursor only to history, never Upcoming or its total", async () => {
    const queries = database([], [row("prepared", "prepared")], [], 75);
    const cursor = { closedAt: "2026-09-16T10:00:00.000Z", id: "00000000-0000-4000-8000-000000000001" };
    const result = await listRooms(JSON.stringify(cursor));
    expect(result).toMatchObject({ open: [], closed: [], closedCount: 75, nextCursor: null });
    expect(result?.prepared).toHaveLength(1);
    expect(queries.roomQueries.filter(q => q.or.mock.calls.length)).toHaveLength(1);
    expect(queries.roomQueries.find(q => q.or.mock.calls.length)?.or).toHaveBeenCalledWith(`closed_at.lt.${cursor.closedAt},and(closed_at.eq.${cursor.closedAt},id.lt.${cursor.id})`);
    expect(queries.stats.in).not.toHaveBeenCalled();
  });

  it("does not query rooms when the resolved workspace is not the caller's", async () => {
    database([], [], [], 0);
    mocks.caller.mockResolvedValue({ userId: "user-b", orgId: "org-b", orgRole: "org:admin" });
    expect(await listRooms()).toBeNull();
    expect(mocks.from.mock.calls.map(([table]) => table)).toEqual(["workspaces"]);
  });
});
