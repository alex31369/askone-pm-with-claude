import { beforeEach, describe, expect, it, vi } from "vitest";

// Real actions, validation and permissions. Database, Origin, session, rate
// limiter, cache and mail adapters are mocked; integration proves SQL effects.
const mocks = vi.hoisted(() => ({ rpc: vi.fn(), resolve: vi.fn(), current: vi.fn(),
  limit: vi.fn(), origin: vi.fn(), revalidate: vi.fn(), visitor: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidate }));
vi.mock("next/navigation", () => ({ notFound: () => { throw new Error("not-found"); }, redirect: () => { throw new Error("redirect"); } }));
vi.mock("@/lib/request", () => ({ assertSameOrigin: mocks.origin }));
vi.mock("@/lib/db", () => ({ db: () => ({ rpc: mocks.rpc }) }));
vi.mock("@/lib/rooms", () => ({ resolveRoom: mocks.resolve, resolveRoomById: mocks.resolve, currentWorkspace: mocks.current }));
vi.mock("@/lib/rate-limit", () => ({ rateLimit: mocks.limit }));
vi.mock("@/lib/close-email", () => ({ deliverCloseEmail: vi.fn(), recipientHash: () => "hash" }));
vi.mock("@/lib/visitor", () => ({ requireVisitor: mocks.visitor, prepareVisitor: vi.fn(),
  CookiesRequired: class extends Error {}, ParticipantBanned: class extends Error {},
  RoomFull: class extends Error {}, RoomNotOpen: class extends Error {} }));

import { previewRoomModeration, updateRoomModeration, updateRoomName } from "@/app/actions";
import { moderationConfirmation, roomModerationInput } from "@/lib/validation";

const workspace = { id: "workspace-a", kind: "organization", clerk_org_id: "org-a" };
const caller = { userId: "user-a", orgId: "org-a", orgRole: "org:admin" };
const room = { id: "room-a", code: "ABC123", status: "open", moderated: true };
const snapshot = { moderated: true, pendingCount: 4, pendingToken: "a".repeat(32) };
const input = { moderation: "none" as const, pendingToken: snapshot.pendingToken };
const operations = [
  ["rename", () => updateRoomName("ABC123", "Renamed")],
  ["preview", () => previewRoomModeration("ABC123")],
  ["moderation", () => updateRoomModeration("ABC123", input)],
] as const;

beforeEach(() => {
  vi.clearAllMocks();
  mocks.resolve.mockResolvedValue({ workspace, room });
  mocks.current.mockResolvedValue({ workspace, caller });
  mocks.limit.mockResolvedValue(null);
  mocks.origin.mockResolvedValue(undefined);
  mocks.rpc.mockResolvedValue({ data: { applied: true }, error: null });
});

describe("room settings authorization", () => {
  it.each(operations)("%s refuses foreign, missing, signed-out and moderator callers alike", async (_name, run) => {
    for (const actor of [{ ...caller, orgId: "org-b" }, { ...caller, orgRole: "org:moderator" }, null]) {
      mocks.current.mockResolvedValue(actor ? { workspace, caller: actor } : null);
      await expect(run()).rejects.toThrow("not-found");
    }
    mocks.resolve.mockResolvedValue(null);
    await expect(run()).rejects.toThrow("not-found");
    expect(mocks.rpc).not.toHaveBeenCalled();
    expect(mocks.limit).not.toHaveBeenCalled();
    expect(mocks.visitor).not.toHaveBeenCalled();
  });
  it.each(operations)("%s checks Origin before the read and uses the shared room rate bucket", async (_name, run) => {
    mocks.origin.mockRejectedValueOnce(new Error("bad-origin"));
    await expect(run()).rejects.toThrow("bad-origin");
    expect(mocks.resolve).not.toHaveBeenCalled();
    mocks.limit.mockResolvedValue({ error: "Wait", retryAfter: 12 });
    expect(await run()).toEqual({ error: "Wait", retryAfter: 12 });
    expect(mocks.limit).toHaveBeenCalledWith(workspace.id, caller.userId, "room", 30);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
});

describe("room settings contracts", () => {
  it.each(["prepared", "open", "closed"])("renames a %s room with no lifecycle or moderation write", async status => {
    mocks.resolve.mockResolvedValue({ workspace, room: { ...room, status } });
    expect(await updateRoomName("abc123", " <script>plain text</script> ")).toEqual({ ok: true });
    expect(mocks.rpc).toHaveBeenCalledWith("update_room_name", { p_room_id: room.id, p_name: "<script>plain text</script>" });
    expect(mocks.revalidate.mock.calls.map(([path]) => path)).toEqual(["/rooms", "/rooms/ABC123", "/r/ABC123", "/r/ABC123/projector"]);
  });
  it("uses the creation fallback for blank names and refuses overlong names", async () => {
    await updateRoomName("ABC123", "  ");
    expect(mocks.rpc).toHaveBeenCalledWith("update_room_name", { p_room_id: room.id, p_name: "Q&A" });
    mocks.rpc.mockClear();
    expect(await updateRoomName("ABC123", "x".repeat(81))).toHaveProperty("error");
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
  it("loads a snapshot without a mutation or question/participant details", async () => {
    mocks.rpc.mockResolvedValue({ data: { ...snapshot, body: "PRIVATE", participant: "SECRET" }, error: null });
    expect(await previewRoomModeration("ABC123")).toEqual({ confirmation: { ...snapshot, moderation: "manual" } });
    expect(mocks.rpc).toHaveBeenCalledWith("room_moderation_state", { p_room_id: room.id });
    expect(mocks.revalidate).not.toHaveBeenCalled();
  });
  it("passes the confirmed digest to the locked SQL write and refreshes all surfaces", async () => {
    expect(await updateRoomModeration("ABC123", input)).toEqual({ ok: true });
    expect(mocks.rpc).toHaveBeenCalledWith("set_room_moderation", {
      p_room_id: room.id, p_moderated: false, p_moderation: "none",
      p_ai_allowance: undefined, p_pending_token: snapshot.pendingToken,
    });
    expect(mocks.revalidate).toHaveBeenCalledTimes(4);
  });
  it("returns a refreshed confirmation without retrying a stale write automatically", async () => {
    const fresh = { ...snapshot, pendingCount: 5, pendingToken: "b".repeat(32) };
    mocks.rpc.mockResolvedValue({ data: { applied: false, confirmation: fresh }, error: null });
    expect(await updateRoomModeration("ABC123", input)).toEqual({
      error: "The waiting questions changed. Review the updated count and confirm again.",
      confirmation: { ...fresh, moderation: "manual" },
    });
    expect(mocks.rpc).toHaveBeenCalledTimes(1);
    expect(mocks.revalidate).not.toHaveBeenCalled();
  });
  it("refuses missing/malformed confirmation tokens before calling SQL", async () => {
    for (const pendingToken of ["", "a".repeat(31), "z".repeat(32)]) {
      expect(await updateRoomModeration("ABC123", { ...input, pendingToken })).toHaveProperty("error");
    }
    expect(mocks.rpc).not.toHaveBeenCalled();
    expect(roomModerationInput.safeParse({ ...input, moderation: "false" }).success).toBe(false);
    expect(moderationConfirmation.safeParse({ ...snapshot, pendingCount: -1 }).success).toBe(false);
  });
});
