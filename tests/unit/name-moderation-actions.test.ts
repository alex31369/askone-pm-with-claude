import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ModerationResult } from "@/lib/moderation-ai";
import { NAME_MODERATION_REFUSAL, NAME_MODERATION_SANCTION } from "@/lib/moderation-copy";

const mocks = vi.hoisted(() => ({
  rpc: vi.fn(), resolve: vi.fn(), visitor: vi.fn(), tokenHash: vi.fn(), limit: vi.fn(),
  classifyName: vi.fn(), origin: vi.fn(), revalidate: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidate }));
vi.mock("next/navigation", () => ({
  redirect: vi.fn(() => { throw new Error("redirect"); }),
  notFound: vi.fn(() => { throw new Error("not-found"); }),
}));
vi.mock("@/lib/request", () => ({ assertSameOrigin: mocks.origin }));
vi.mock("@/lib/db", () => ({ db: () => ({ rpc: mocks.rpc }) }));
vi.mock("@/lib/rooms", () => ({
  resolveRoom: mocks.resolve,
  resolveRoomById: vi.fn(),
  currentWorkspace: vi.fn(),
  roomView: vi.fn(),
}));
vi.mock("@/lib/visitor", () => ({
  requireVisitor: mocks.visitor,
  visitorTokenHash: mocks.tokenHash,
  prepareVisitor: vi.fn(),
  CookiesRequired: class CookiesRequired extends Error {},
  ParticipantBanned: class ParticipantBanned extends Error {},
  RoomFull: class RoomFull extends Error {},
  RoomNotOpen: class RoomNotOpen extends Error {},
}));
vi.mock("@/lib/rate-limit", () => ({ rateLimit: mocks.limit }));
vi.mock("@/lib/moderation-ai", async importOriginal => ({
  ...(await importOriginal<typeof import("@/lib/moderation-ai")>()),
  moderationClassifier: () => ({ classifyName: mocks.classifyName }),
}));
vi.mock("@/lib/authz", async importOriginal => ({
  ...(await importOriginal<typeof import("@/lib/authz")>()),
  requireWorkspaceAccess: vi.fn(),
}));
vi.mock("@/lib/session", () => ({ currentCaller: vi.fn(), currentEntitlements: vi.fn() }));
vi.mock("@/lib/close-email", () => ({ deliverCloseEmail: vi.fn(), recipientHash: vi.fn() }));

import { setDisplayName } from "@/app/actions";

const room = {
  id: "00000000-0000-4000-8000-000000000001",
  code: "ABC123",
  name: "Workshop",
  description: null,
  status: "open",
  moderation: "manual",
  moderated: true,
  ai_question_allowance: null,
};
const workspace = { id: "00000000-0000-4000-8000-000000000002", kind: "organization", clerkOrgId: "org_test" };
const visitor = { id: "00000000-0000-4000-8000-000000000003", tokenHash: "a".repeat(64), displayName: null };

beforeEach(() => {
  vi.clearAllMocks();
  mocks.resolve.mockResolvedValue({ room, workspace });
  mocks.tokenHash.mockResolvedValue(visitor.tokenHash);
  mocks.visitor.mockResolvedValue(visitor);
  mocks.limit.mockResolvedValue(null);
  mocks.rpc.mockImplementation((name: string) => Promise.resolve({
    data: name === "sanction_participant_name" ? "2026-09-22T12:00:00.000Z" : null,
    error: null,
  }));
});

describe("display-name screening action", () => {
  it.each([
    ["confident accept", { kind: "answered", verdict: "accept", confidence: 0.99, probability: 0.99, model: "accept-model" }, "set"],
    ["confident reject", { kind: "answered", verdict: "reject", confidence: 0.99, probability: 0.99, model: "reject-model" }, "sanction"],
    ["below-threshold accept", { kind: "answered", verdict: "accept", confidence: 0.79, probability: 0.79, model: "low-accept" }, "refuse"],
    ["below-threshold reject", { kind: "answered", verdict: "reject", confidence: 0.79, probability: 0.79, model: "low-reject" }, "refuse"],
    // 0.85 is the discriminating pair: above the *question* threshold and below
    // the name one, so these two rows fail the moment someone merges the two
    // constants back together. The measured case is real — the classifier
    // accepts `chuj` as a plausible name at 0.85, and at 0.8 that went to the
    // wall (`src/lib/moderation-ai.ts`, NAME_MODERATION_THRESHOLD).
    ["above questions, below names: accept", { kind: "answered", verdict: "accept", confidence: 0.85, probability: 0.85, model: "mid-accept" }, "refuse"],
    ["above questions, below names: reject", { kind: "answered", verdict: "reject", confidence: 0.85, probability: 0.85, model: "mid-reject" }, "refuse"],
    ["at the name threshold: accept", { kind: "answered", verdict: "accept", confidence: 0.9, probability: 0.9, model: "at-accept" }, "set"],
    ["at the name threshold: reject", { kind: "answered", verdict: "reject", confidence: 0.9, probability: 0.9, model: "at-reject" }, "sanction"],
    ["malformed", { kind: "malformed" }, "refuse"],
    ["timeout", { kind: "unavailable", reason: "timeout" }, "refuse"],
    ["HTTP failure", { kind: "unavailable", reason: "http", status: 503 }, "refuse"],
    ["network failure", { kind: "unavailable", reason: "network" }, "refuse"],
  ] satisfies readonly (readonly [string, ModerationResult, "set" | "sanction" | "refuse"])[])(
    "$0 maps to $2", async (_label, result, outcome) => {
      mocks.classifyName.mockResolvedValue(result);
      const response = await setDisplayName(room.code, "Candidate");
      expect(mocks.classifyName).toHaveBeenCalledExactlyOnceWith({ name: "Candidate" });
      if (outcome === "set") {
        expect(response).toEqual({ ok: true });
        expect(mocks.rpc).toHaveBeenCalledWith("set_participant_name", {
          p_room_id: room.id, p_participant_id: visitor.id, p_name: "Candidate",
        });
      } else if (outcome === "sanction") {
        // The model id comes from the row, not from a literal: a sanction
        // records which model decided, and a literal could only ever be right
        // for whichever row was written first.
        if (result.kind !== "answered") throw new Error("a sanction row is always an answered one");
        expect(response).toEqual({ error: NAME_MODERATION_SANCTION, nameBlockedUntil: "2026-09-22T12:00:00.000Z" });
        expect(mocks.rpc).toHaveBeenCalledWith("sanction_participant_name", {
          p_room_id: room.id, p_participant_id: visitor.id, p_model: result.model,
        });
        expect(mocks.rpc.mock.calls.some(([name]) => name === "set_participant_name")).toBe(false);
      } else {
        expect(response).toEqual({ error: NAME_MODERATION_REFUSAL });
        expect(mocks.rpc.mock.calls.some(([name]) => name === "set_participant_name" || name === "sanction_participant_name")).toBe(false);
      }
    },
  );

  it("refuses an active workspace block before validation, admission, rate spend or classification", async () => {
    mocks.rpc.mockResolvedValueOnce({ data: "2026-09-22T12:00:00.000Z", error: null });
    const response = await setDisplayName(room.code, "x".repeat(25));
    expect(response).toMatchObject({ nameBlockedUntil: "2026-09-22T12:00:00.000Z" });
    expect(mocks.rpc).toHaveBeenCalledExactlyOnceWith("participant_name_block_expiry", {
      p_workspace_id: workspace.id, p_token_hash: visitor.tokenHash,
    });
    expect(mocks.visitor).not.toHaveBeenCalled();
    expect(mocks.limit).not.toHaveBeenCalled();
    expect(mocks.classifyName).not.toHaveBeenCalled();
  });

  it("never reaches the classifier when admission or the existing name bucket refuses", async () => {
    mocks.visitor.mockRejectedValueOnce(new Error("admission refused"));
    await expect(setDisplayName(room.code, "Marta")).rejects.toThrow("admission refused");
    expect(mocks.classifyName).not.toHaveBeenCalled();

    mocks.visitor.mockResolvedValueOnce(visitor);
    mocks.limit.mockResolvedValueOnce({ error: "Slow down.", retryAfter: 12 });
    expect(await setDisplayName(room.code, "Marta")).toEqual({ error: "Slow down.", retryAfter: 12 });
    expect(mocks.classifyName).not.toHaveBeenCalled();
  });

  it("refuses a blocklisted name before, and instead of, the classifier, and never blocks the person", async () => {
    // Even a confident reject would not be asked for: the list needs no vendor.
    mocks.classifyName.mockResolvedValue({
      kind: "answered", verdict: "reject", confidence: 0.99, probability: 0.99, model: "never-asked",
    });
    expect(await setDisplayName(room.code, "C i a p a k")).toEqual({ error: NAME_MODERATION_REFUSAL });
    expect(mocks.classifyName).not.toHaveBeenCalled();
    // A list cannot tell a slur from a surname containing it, so no sanction and no write.
    expect(mocks.rpc.mock.calls.some(([name]) => name === "sanction_participant_name" || name === "set_participant_name")).toBe(false);
  });

  it.each(["none", "manual", "ai"] as const)("screens names while room moderation is %s", async moderation => {
    mocks.resolve.mockResolvedValue({
      room: { ...room, moderation, moderated: moderation !== "none" }, workspace,
    });
    mocks.classifyName.mockResolvedValue({
      kind: "answered", verdict: "reject", confidence: 0.99, probability: 0.99, model: "mode-independent",
    });
    expect(await setDisplayName(room.code, "Kupa dupa fuck")).toMatchObject({ error: NAME_MODERATION_SANCTION });
    expect(mocks.classifyName).toHaveBeenCalledExactlyOnceWith({ name: "Kupa dupa fuck" });
    expect(mocks.rpc).toHaveBeenCalledWith("sanction_participant_name", expect.objectContaining({ p_model: "mode-independent" }));
  });

  it("clears without a block read or classifier call even while the fake outcome is unavailable", async () => {
    mocks.classifyName.mockResolvedValue({ kind: "unavailable", reason: "network" });
    expect(await setDisplayName(room.code, "   ")).toEqual({ ok: true });
    expect(mocks.tokenHash).not.toHaveBeenCalled();
    expect(mocks.classifyName).not.toHaveBeenCalled();
    expect(mocks.rpc).toHaveBeenCalledExactlyOnceWith("set_participant_name", {
      p_room_id: room.id, p_participant_id: visitor.id, p_name: "",
    });
  });

  it("lets validation own malformed runtime input without throwing", async () => {
    expect(await setDisplayName(room.code, 42 as unknown as string))
      .toEqual({ error: "A display name is at most 24 characters." });
    expect(mocks.visitor).not.toHaveBeenCalled();
    expect(mocks.classifyName).not.toHaveBeenCalled();
  });
});
