import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ rpc: vi.fn(), resolve: vi.fn(), current: vi.fn(), limit: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect: vi.fn(() => { throw new Error("redirect"); }) }));
vi.mock("@/lib/request", () => ({ assertSameOrigin: vi.fn() }));
vi.mock("@/lib/db", () => ({ db: () => ({ rpc: mocks.rpc }) }));
vi.mock("@/lib/rooms", () => ({ resolveRoom: mocks.resolve, resolveRoomById: mocks.resolve, currentWorkspace: mocks.current }));
vi.mock("@/lib/rate-limit", () => ({ rateLimit: mocks.limit }));
vi.mock("@/lib/organization-service", () => ({ verifiedEmail: vi.fn() }));
vi.mock("@/lib/env", () => ({ env: () => ({ APP_URL: "https://askone.example", PARTICIPANT_COOKIE_SECRET: "x".repeat(32) }) }));
import { banParticipant, setPinned, markAnswered, saveQuestionAnswer, openRoom, closeRoom, reopenRoom, updateRoomDescription } from "@/app/actions";
const roomId = "00000000-0000-4000-8000-000000000001";
const actorId = "00000000-0000-4000-8000-000000000002";
const workspace = { id: "workspace-a", kind: "organization", clerk_org_id: "org-a" };
beforeEach(() => {
  vi.clearAllMocks(); mocks.resolve.mockResolvedValue({ room: { id: roomId, code: "ABC123" }, workspace });
  mocks.current.mockResolvedValue({ workspace, caller: { userId: "user-a", orgId: "org-a", orgRole: "org:admin" } });
  mocks.rpc.mockResolvedValue({ data: "2026-09-20T12:00:00Z", error: null });
  mocks.limit.mockResolvedValue(null);
});
describe("actions use the authorized room and permission", () => {
  it("refuses room management and moderation writes when the member's bucket is exhausted", async () => {
    const refused = { error: "Please wait", retryAfter: 30 };
    mocks.limit.mockResolvedValue(refused);
    const form = new FormData(); form.set("roomId", roomId);
    for (const action of [() => openRoom({}, form), () => closeRoom(form), () => reopenRoom({}, form),
      () => updateRoomDescription("ABC123", "test"), () => setPinned("ABC123", actorId, true),
      () => markAnswered("ABC123", actorId), () => saveQuestionAnswer("ABC123", actorId, "Written"),
      () => banParticipant("ABC123", actorId)]) {
      expect(await action()).toEqual(refused);
    }
    expect(mocks.rpc).not.toHaveBeenCalled();
    expect(mocks.limit).toHaveBeenCalledWith(workspace.id, "user-a", "room", 30);
    expect(mocks.limit).toHaveBeenCalledWith(workspace.id, "user-a", "moderate", 120);
    expect(mocks.limit).toHaveBeenCalledWith(workspace.id, "user-a", "ban", 20);
  });
  it("passes the resolved room into the ban transaction even for a forged participant ID", async () => {
    expect(await banParticipant("ABC123", actorId)).toEqual({ ok: true, bannedUntil: "2026-09-20T12:00:00.000Z" });
    expect(mocks.rpc).toHaveBeenCalledWith("ban_participant", { p_room_id: roomId, p_participant_id: actorId, p_banned_by: "user-a" });
  });
  it("refuses cross-workspace ban, pin and answer before a write", async () => {
    mocks.current.mockResolvedValue({ caller: { userId: "user-b", orgId: "org-b", orgRole: "org:admin" } });
    await expect(banParticipant("ABC123", actorId)).rejects.toThrow("Not allowed");
    await expect(setPinned("ABC123", actorId, true)).rejects.toThrow("Not allowed");
    await expect(markAnswered("ABC123", actorId)).rejects.toThrow("Not allowed");
    await expect(saveQuestionAnswer("ABC123", actorId, "Written")).rejects.toThrow("Not allowed");
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
  it("lets moderators pin and answer", async () => {
    mocks.current.mockResolvedValue({ workspace, caller: { userId: "mod-a", orgId: "org-a", orgRole: "org:moderator" } });
    await setPinned("ABC123", actorId, true); await markAnswered("ABC123", actorId);
    await saveQuestionAnswer("ABC123", actorId, "Written", true);
    expect(mocks.rpc).toHaveBeenLastCalledWith("save_question_answer", {
      p_room_id: roomId, p_question_id: actorId, p_answer: "Written", p_mark_answered: true,
    });
  });
  it("explains why a pending question cannot be commented on", async () => {
    mocks.rpc.mockResolvedValue({ data: null, error: { message: "question_not_commentable" } });
    expect(await saveQuestionAnswer("ABC123", actorId, "Wait for approval"))
      .toEqual({ error: "Approve the question before commenting." });
  });
});
