import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Real Server Actions, validation, permission checks and time conversion.
// Fake database, verified caller, cookie adapter, Origin, cache and mail; SQL
// atomicity/admission are covered by integration/prepared-rooms.test.ts.
const mocks = vi.hoisted(() => ({
  rpc: vi.fn(), resolve: vi.fn(), current: vi.fn(), limit: vi.fn(), origin: vi.fn(),
  revalidate: vi.fn(), visitor: vi.fn(), deliver: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidate }));
vi.mock("next/navigation", () => ({
  redirect: vi.fn(() => { throw new Error("redirect"); }),
  notFound: vi.fn(() => { throw new Error("not-found"); }),
}));
vi.mock("@/lib/request", () => ({ assertSameOrigin: mocks.origin }));
vi.mock("@/lib/db", () => ({ db: () => ({ rpc: mocks.rpc }) }));
vi.mock("@/lib/rooms", () => ({ resolveRoom: mocks.resolve, resolveRoomById: mocks.resolve, currentWorkspace: mocks.current }));
vi.mock("@/lib/rate-limit", () => ({ rateLimit: mocks.limit }));
vi.mock("@/lib/close-email", () => ({ deliverCloseEmail: mocks.deliver, recipientHash: () => "recipient-hash" }));
vi.mock("@/lib/visitor", () => ({
  requireVisitor: mocks.visitor, prepareVisitor: vi.fn(),
  CookiesRequired: class extends Error {}, ParticipantBanned: class extends Error {},
  RoomFull: class extends Error {}, RoomNotOpen: class extends Error {},
}));

import { duplicateRoom, reopenRoom, askQuestion, closeRoom, deletePreparedRoom, openPreparedRoom, openRoom, setDisplayName, setVote, updatePreparedRoom } from "@/app/actions";
import { retryCloseEmail } from "@/app/email-actions";
import { MAX_PREPARED_ROOMS } from "@/lib/limits";
import { FREE, PREMIUM } from "@/lib/plan";
import type { PreparedRoomInput } from "@/lib/validation";

const roomId = "00000000-0000-4000-8000-000000000001";
const requestId = "00000000-0000-4000-8000-000000000002";
const workspace = { id: "workspace-a", kind: "organization", clerk_org_id: "org-a" };
const caller = { userId: "user-a", orgId: "org-a", orgRole: "org:admin" };
const room = { id: roomId, code: "ABC123", status: "prepared", starts_at: null, starts_tz: null };
const input: PreparedRoomInput = { name: "Workshop", startsAt: "2026-09-23T18:00", startsTz: "Europe/Warsaw" };
function form(values: Record<string, string> = {}) {
  const data = new FormData();
  for (const [key, value] of Object.entries({ roomId, requestId, intent: "prepare", name: "Workshop", "moderated-present": "1", moderated: "on", ...values })) data.set(key, value);
  return data;
}
const lifecycle = [
  ["duplicate", () => duplicateRoom(form())],
  ["open prepared", () => openPreparedRoom(form())],
  ["edit prepared", () => updatePreparedRoom("ABC123", input)],
  ["delete prepared", () => deletePreparedRoom(form())],
] as const;

beforeEach(() => {
  vi.clearAllMocks();
  mocks.rpc.mockResolvedValue({ error: null });
  mocks.resolve.mockResolvedValue({ room, workspace });
  mocks.current.mockResolvedValue({ workspace, caller, entitlements: FREE });
  mocks.limit.mockResolvedValue(null);
  mocks.origin.mockResolvedValue(undefined);
});
afterEach(() => vi.useRealTimers());

describe("one room creation action", () => {
  it("prepares with an explicit 20-room allowance and canonical schedule, without stamping a participant cap", async () => {
    expect(MAX_PREPARED_ROOMS).toBe(20);
    expect(await openRoom({}, form({ startsAt: "2026-03-29T02:30", startsTz: "europe/warsaw", workspaceId: "forged-workspace" }))).toEqual({});
    expect(mocks.rpc).toHaveBeenCalledWith("prepare_room", {
      p_workspace_id: workspace.id, p_code: expect.any(String), p_name: "Workshop", p_moderated: true,
      p_moderation: "manual", p_ai_allowance: undefined,
      p_request_id: requestId, p_prepared_limit: 20,
      p_starts_at: "2026-03-29T01:30:00.000Z", p_starts_tz: "Europe/Warsaw",
    });
    expect(mocks.visitor).not.toHaveBeenCalled();
  });

  it("opens now with the session allowances and ignores even invalid Starts", async () => {
    mocks.current.mockResolvedValue({ workspace, caller, entitlements: PREMIUM });
    expect(await openRoom({}, form({ intent: "open", startsAt: "unfinished", startsTz: "invalid" }))).toEqual({});
    expect(mocks.rpc).toHaveBeenCalledWith("open_room", {
      p_workspace_id: workspace.id, p_code: expect.any(String), p_name: "Workshop", p_moderated: true,
      p_moderation: "manual", p_ai_allowance: undefined,
      p_request_id: requestId, p_participant_cap: 1000, p_open_limit: 10, p_branding: true,
    });
  });

  it("uses the same request UUID on code collision and a later uncertain retry", async () => {
    mocks.rpc.mockResolvedValueOnce({ error: { message: "rooms_code_key" } })
      .mockRejectedValueOnce(new Error("connection lost"))
      .mockResolvedValueOnce({ data: { status: "closed" }, error: null });
    const data = form({ startsAt: input.startsAt, startsTz: input.startsTz });
    await expect(openRoom({}, data)).rejects.toThrow("connection lost");
    expect(await openRoom({}, data)).toEqual({});
    expect(mocks.rpc).toHaveBeenCalledTimes(3);
    for (const [rpc, args] of mocks.rpc.mock.calls) {
      expect(rpc).toBe("prepare_room");
      expect(args).toMatchObject({ p_request_id: requestId, p_name: "Workshop", p_starts_at: "2026-09-23T16:00:00.000Z" });
    }
  });

  it("keeps an unnamed creation payload unchanged across midnight", async () => {
    vi.useFakeTimers(); vi.setSystemTime(new Date("2026-09-16T23:59:59Z"));
    await openRoom({}, form({ name: "" }));
    vi.setSystemTime(new Date("2026-09-17T00:00:01Z"));
    await openRoom({}, form({ name: "" }));
    expect(mocks.rpc.mock.calls.map(([, args]) => args.p_name)).toEqual(["Q&A", "Q&A"]);
    expect(mocks.rpc.mock.calls.map(([, args]) => args.p_request_id)).toEqual([requestId, requestId]);
  });

  it.each([
    ["prepared_room_limit_reached", "20 upcoming rooms"],
    ["room_limit_reached", "already have a room open"],
    ["request_conflict", "retry differs"],
  ])("returns actionable creation error %s", async (message, expected) => {
    mocks.rpc.mockResolvedValue({ error: { message } });
    expect((await openRoom({}, form())).error).toContain(expected);
  });

  it.each<Record<string, string>>([
    { startsAt: "2026-02-30T12:00", startsTz: "UTC" },
    { startsAt: "2026-09-16T12:00", startsTz: "Unknown/Zone" },
    { requestId: "bad-request-id" }, { intent: "unknown" }, { name: "x".repeat(81) },
  ])("refuses invalid creation inputs before an RPC: %j", async values => {
    expect((await openRoom({}, form(values))).error).toBeTruthy();
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it("preserves plain text and the unchecked moderation setting", async () => {
    const data = form({ name: "<script>alert(1)</script>" }); data.delete("moderated");
    await openRoom({}, data);
    expect(mocks.rpc.mock.calls[0][1]).toMatchObject({ p_name: "<script>alert(1)</script>", p_moderated: false });
  });

  it("refuses a forged owning workspace before creation", async () => {
    mocks.current.mockResolvedValue({ workspace, caller: { ...caller, orgId: "org-b" }, entitlements: FREE });
    await expect(openRoom({}, form())).rejects.toThrow("Not allowed");
    expect(mocks.rpc).not.toHaveBeenCalled();
    expect(mocks.limit).not.toHaveBeenCalled();
  });
});

describe("prepared lifecycle action boundaries", () => {
  it.each(lifecycle)("%s uses the same 404 for missing and foreign rooms", async (_name, action) => {
    mocks.current.mockResolvedValue({ workspace: { ...workspace, clerk_org_id: "org-b" }, caller: { ...caller, orgId: "org-b" }, entitlements: PREMIUM });
    await expect(action()).rejects.toThrow("not-found");
    mocks.resolve.mockResolvedValue(null);
    await expect(action()).rejects.toThrow("not-found");
    expect(mocks.rpc).not.toHaveBeenCalled();
    expect(mocks.limit).not.toHaveBeenCalled();
  });

  it.each(lifecycle)("%s requires room:manage, not moderation", async (_name, action) => {
    mocks.current.mockResolvedValue({ workspace, caller: { ...caller, orgRole: "org:moderator" }, entitlements: PREMIUM });
    await expect(action()).rejects.toThrow("not-found");
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it.each(lifecycle)("%s checks Origin and the shared authorized room bucket", async (_name, action) => {
    mocks.origin.mockRejectedValueOnce(new Error("bad-origin"));
    await expect(action()).rejects.toThrow("bad-origin");
    expect(mocks.resolve).not.toHaveBeenCalled();
    mocks.limit.mockResolvedValue({ error: "Wait", retryAfter: 15 });
    expect(await action()).toEqual({ error: "Wait", retryAfter: 15 });
    expect(mocks.limit).toHaveBeenCalledWith(workspace.id, caller.userId, "room", 30);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it("opens using the entitlement at first opening and revalidates every room surface", async () => {
    mocks.current.mockResolvedValue({ workspace, caller, entitlements: PREMIUM });
    expect(await openPreparedRoom(form())).toEqual({ ok: true });
    expect(mocks.rpc).toHaveBeenCalledWith("open_prepared_room", { p_room_id: roomId, p_participant_cap: 1000, p_open_limit: 10, p_branding: true });
    expect(mocks.revalidate.mock.calls.map(([path]) => path)).toEqual(["/rooms", "/rooms/ABC123", "/r/ABC123", "/r/ABC123/projector"]);
  });

  it("keeps the later repeated-hour instant when only the name is edited, without writing moderation", async () => {
    const later = "2026-10-25T01:30:00+00:00";
    mocks.resolve.mockResolvedValue({ room: { ...room, starts_at: later, starts_tz: "Europe/Warsaw" }, workspace });
    expect(await updatePreparedRoom("ABC123", { ...input, name: "Renamed", startsAt: "2026-10-25T02:30" })).toEqual({ ok: true });
    expect(mocks.rpc).toHaveBeenCalledWith("update_prepared_room", { p_room_id: roomId, p_name: "Renamed", p_starts_at: later, p_starts_tz: "Europe/Warsaw" });
  });

  it("converts an edited repeated time compatibly and clears both schedule fields together", async () => {
    mocks.resolve.mockResolvedValue({ room: { ...room, starts_at: "2026-10-25T01:30:00Z", starts_tz: "Europe/Warsaw" }, workspace });
    await updatePreparedRoom("ABC123", { ...input, startsAt: "2026-10-25T02:45" });
    expect(mocks.rpc.mock.calls[0][1]).toMatchObject({ p_starts_at: "2026-10-25T00:45:00.000Z", p_starts_tz: "Europe/Warsaw" });
    await updatePreparedRoom("ABC123", { ...input, startsAt: "" });
    expect(mocks.rpc.mock.calls[1][1]).toMatchObject({ p_starts_at: undefined, p_starts_tz: undefined });
  });

  it.each(lifecycle.filter(([name]) => name !== "duplicate"))("%s reports a lifecycle race without throwing the PostgREST 500", async (_name, action) => {
    mocks.rpc.mockResolvedValue({ error: { code: "P0002", message: "room_not_prepared" } });
    expect(await action()).toEqual({ error: "This room is no longer prepared. Refresh to see its current state." });
  });

  it("a stale Close on a prepared room cannot crash or send a close email", async () => {
    mocks.rpc.mockResolvedValue({ error: { code: "P0002", message: "room_not_open" } });
    expect(await closeRoom(form())).toEqual({ error: "This room hasn’t opened yet." });
    expect(mocks.deliver).not.toHaveBeenCalled();
  });

  it("a prepared room has no closing email and is not mislabeled open", async () => {
    expect(await retryCloseEmail("ABC123")).toEqual({ error: "This room has no closing email." });
    expect(mocks.deliver).not.toHaveBeenCalled();
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it("public actions refuse a prepared room without admitting any anonymous identity", async () => {
    for (const action of [() => askQuestion("ABC123", "Can I join?", requestId), () => setVote("ABC123", requestId, true), () => setDisplayName("ABC123", "Visitor")]) {
      expect(await action()).toEqual({ error: "This room hasn’t opened yet." });
    }
    expect(mocks.visitor).not.toHaveBeenCalled();
    expect(mocks.current).not.toHaveBeenCalled();
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
});


describe("room duplication and reopening stamp", () => {
  it("copies only the authorized room, retries code collisions with the same request and maps the allowance", async () => {
    mocks.rpc.mockResolvedValueOnce({ error: { message: "rooms_code_key" } }).mockResolvedValueOnce({ data: { code: "COPY23" }, error: null });
    expect(await duplicateRoom(form({workspaceId:"forged"}))).toEqual({ok:true,code:"COPY23"});
    for (const [name,args] of mocks.rpc.mock.calls) {
      expect(name).toBe("duplicate_room");
      expect(args).toMatchObject({p_workspace_id:workspace.id,p_source_room_id:roomId,p_request_id:requestId,p_prepared_limit:20});
    }
    mocks.rpc.mockResolvedValue({error:{message:"prepared_room_limit_reached"}});
    expect(await duplicateRoom(form())).toEqual({error:"You already have 20 upcoming rooms. Open or delete one first."});
  });
  it("passes the current branding and capacity features on reopening", async () => {
    for (const entitlements of [PREMIUM,FREE]) {
      mocks.current.mockResolvedValue({workspace,caller,entitlements});
      expect(await reopenRoom({},form())).toEqual({});
      expect(mocks.rpc).toHaveBeenLastCalledWith("reopen_room",{p_room_id:roomId,p_open_limit:entitlements.openRoomLimit,
        p_participant_cap:entitlements.participantCap,p_branding:entitlements.branding});
    }
  });
});
