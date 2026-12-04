import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  rpc: vi.fn(), resolve: vi.fn(), limit: vi.fn(), origin: vi.fn(), visitor: vi.fn(),
  classify: vi.fn(), revalidate: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidate }));
vi.mock("next/navigation", () => ({ notFound: () => { throw new Error("not-found"); }, redirect: () => { throw new Error("redirect"); } }));
vi.mock("@/lib/request", () => ({ assertSameOrigin: mocks.origin }));
vi.mock("@/lib/db", () => ({ db: () => ({ rpc: mocks.rpc }) }));
vi.mock("@/lib/rooms", () => ({ resolveRoom: mocks.resolve, resolveRoomById: mocks.resolve, currentWorkspace: vi.fn() }));
vi.mock("@/lib/rate-limit", () => ({ rateLimit: mocks.limit }));
vi.mock("@/lib/close-email", () => ({ deliverCloseEmail: vi.fn(), recipientHash: () => "hash" }));
vi.mock("@/lib/visitor", () => ({
  requireVisitor: mocks.visitor, prepareVisitor: vi.fn(),
  CookiesRequired: class extends Error {}, ParticipantBanned: class extends Error {},
  RoomFull: class extends Error {}, RoomNotOpen: class extends Error {},
}));
// `moderationContext` is real on purpose: it is pure, it decides what the room
// description the action sends actually looks like, and a reimplementation here
// would be a second copy of the budget free to drift from the first.
vi.mock("@/lib/moderation-ai", async importOriginal => ({
  moderationContext: (await importOriginal<typeof import("@/lib/moderation-ai")>()).moderationContext,
  moderationClassifier: () => ({ classify: mocks.classify }),
  moderationStatus: (result: { kind: string; verdict?: string; confidence?: number }) =>
    result.kind !== "answered" || (result.confidence ?? 0) < 0.8 ? "pending" : result.verdict === "accept" ? "approved" : "hidden",
}));

import { askQuestion } from "@/app/actions";

const roomId = "00000000-0000-4000-8000-000000000001";
const questionId = "00000000-0000-4000-8000-000000000002";
const requestId = "00000000-0000-4000-8000-000000000003";
const room = {
  id: roomId, code: "ABC123", name: "Product discovery workshop",
  description: "Prioritising discovery interviews", status: "open",
  moderation: "ai", moderated: true, ai_question_allowance: 1_000,
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.origin.mockResolvedValue(undefined);
  mocks.resolve.mockResolvedValue({ room, workspace: { id: "workspace-a" } });
  mocks.visitor.mockResolvedValue({ id: "visitor-a", tokenHash: "visitor-hash" });
  mocks.limit.mockResolvedValue(null);
  mocks.rpc.mockImplementation((name: string, args: { p_status?: string }) => {
    if (name === "ask_question") return Promise.resolve({ data: {
      id: questionId, status: "pending", moderation_source: "ai", ai_decided_at: null,
    }, error: null });
    if (name === "complete_ai_moderation") return Promise.resolve({ data: { status: args.p_status }, error: null });
    if (name === "release_ai_moderation") return Promise.resolve({ data: { status: "pending" }, error: null });
    throw new Error(`Unexpected RPC ${name}`);
  });
});

describe("AI moderation inside ask", () => {
  it.each([
    [{ kind: "answered", verdict: "accept", confidence: 0.99, probability: 0.99, model: "typesafe/jev-1.13-build" }, "approved", false],
    [{ kind: "answered", verdict: "reject", confidence: 0.94, probability: 0.94, model: "typesafe/jev-1.13-build" }, "hidden", false],
    [{ kind: "answered", verdict: "reject", confidence: 0.56, probability: 0.56, model: "typesafe/jev-1.13-build" }, "pending", true],
  ] as const)("records an answered verdict as %s", async (answer, expectedStatus, pending) => {
    mocks.classify.mockResolvedValue(answer);
    expect(await askQuestion("ABC123", "How many interviews before we trust a pattern?", requestId))
      .toEqual({ ok: true, pending });
    expect(mocks.classify).toHaveBeenCalledWith({
      room: room.name, description: room.description, question: "How many interviews before we trust a pattern?",
    });
    expect(mocks.rpc).toHaveBeenCalledWith("complete_ai_moderation", {
      p_room_id: roomId, p_question_id: questionId, p_status: expectedStatus,
      p_model: answer.model, p_probability: answer.probability,
    });
  });

  it.each([
    { kind: "unavailable", reason: "timeout" },
    { kind: "unavailable", reason: "http", status: 429 },
    { kind: "unavailable", reason: "http", status: 529 },
  ])("releases an allowance reservation and leaves $reason/$status pending", async result => {
    mocks.classify.mockResolvedValue(result);
    expect(await askQuestion("ABC123", "A question?", requestId)).toEqual({ ok: true, pending: true });
    expect(mocks.rpc).toHaveBeenCalledWith("release_ai_moderation", { p_room_id: roomId, p_question_id: questionId });
    expect(mocks.rpc.mock.calls.some(([name]) => name === "complete_ai_moderation")).toBe(false);
  });

  // The model reads a listed word used as a form of address as somebody's name
  // and publishes it (measured 2026-09-25, 10 of 12). The real list, not a
  // mock: the rule is only as good as the entries it holds.
  it("holds a question with a listed word for a person, without asking the provider", async () => {
    expect(await askQuestion("ABC123", "Kurewski, when do we get the slides?", requestId)).toEqual({ ok: true, pending: true });
    expect(mocks.classify).not.toHaveBeenCalled();
    expect(mocks.rpc).toHaveBeenCalledWith("release_ai_moderation", { p_room_id: roomId, p_question_id: questionId });
    expect(mocks.rpc.mock.calls.some(([name]) => name === "complete_ai_moderation")).toBe(false);
  });

  it("classifies a question whose word only contains a listed one", async () => {
    mocks.classify.mockResolvedValue({ kind: "answered", verdict: "accept", confidence: 0.99, probability: 0.99, model: "m" });
    expect(await askQuestion("ABC123", "Will Mr Chujewski present the roadmap?", requestId)).toEqual({ ok: true, pending: false });
    expect(mocks.classify).toHaveBeenCalledTimes(1);
  });

  it("spends a malformed model answer but holds it without invented metadata", async () => {
    mocks.classify.mockResolvedValue({ kind: "malformed" });
    expect(await askQuestion("ABC123", "A question?", requestId)).toEqual({ ok: true, pending: true });
    expect(mocks.rpc).toHaveBeenCalledWith("complete_ai_moderation", {
      p_room_id: roomId, p_question_id: questionId, p_status: "pending",
    });
  });

  it("does not call the provider when the transaction says the allowance was exhausted", async () => {
    mocks.rpc.mockResolvedValueOnce({ data: {
      id: questionId, status: "pending", moderation_source: "person", ai_decided_at: null,
    }, error: null });
    expect(await askQuestion("ABC123", "A question?", requestId)).toEqual({ ok: true, pending: true });
    expect(mocks.classify).not.toHaveBeenCalled();
    expect(mocks.rpc).toHaveBeenCalledTimes(1);
  });
});
