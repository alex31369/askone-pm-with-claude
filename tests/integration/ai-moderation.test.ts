import { afterAll, describe, expect, it } from "vitest";
import {
  PUBLIC_KEY,
  REASON_TO_SKIP,
  SERVER,
  dropWorkspaces,
  makeParticipant,
  makeRoom,
  makeWorkspace,
  publicClient,
  publicKeyPreflight,
} from "./support/project";

describe.skipIf(REASON_TO_SKIP)("K2 AI moderation accounting", () => {
  const workspaces: string[] = [];
  afterAll(async () => { await dropWorkspaces(workspaces); });

  async function organization() {
    const workspace = await makeWorkspace();
    workspaces.push(workspace.id);
    return workspace;
  }

  async function ask(roomId: string, participantId: string, allowance: number) {
    return SERVER.rpc("ask_question", {
      p_room_id: roomId, p_participant_id: participantId, p_body: "How many interviews are enough?",
      p_ai_allowance: allowance,
    });
  }

  async function count(workspaceId: string, day = new Date().toISOString().slice(0, 10)) {
    const result = await SERVER.from("ai_moderation_usage").select("count")
      .eq("workspace_id", workspaceId).eq("day", day).maybeSingle();
    if (result.error) throw result.error;
    return result.data?.count ?? 0;
  }

  it("reserves inside ask, holds over allowance, and refuses a missing allowance", async () => {
    const workspace = await organization();
    const room = await makeRoom(workspace.id, { moderation: "ai", aiAllowance: 2 });
    const participant = await makeParticipant(room.id);

    const missing = await SERVER.rpc("ask_question", {
      p_room_id: room.id, p_participant_id: participant, p_body: "Missing allowance",
      p_ai_allowance: null as unknown as number,
    });
    expect(missing.error?.message).toContain("invalid_limit");
    expect(await count(workspace.id)).toBe(0);

    const first = await ask(room.id, participant, 2);
    const second = await ask(room.id, participant, 2);
    const over = await ask(room.id, participant, 2);
    expect(first.error).toBeNull();
    expect(second.error).toBeNull();
    expect(first.data).toMatchObject({ status: "pending", moderation_source: "ai" });
    expect(second.data).toMatchObject({ status: "pending", moderation_source: "ai" });
    expect(over.data).toMatchObject({ status: "pending", moderation_source: "person", ai_usage_day: null });
    expect(await count(workspace.id)).toBe(2);
  });

  it("does not refund answers after reject, restore, close or delete", async () => {
    const workspace = await organization();
    const room = await makeRoom(workspace.id, { moderation: "ai", aiAllowance: 10 });
    const participant = await makeParticipant(room.id);
    const questions = [];
    for (let index = 0; index < 4; index += 1) {
      const result = await ask(room.id, participant, 10);
      expect(result.error).toBeNull();
      questions.push(result.data!);
    }
    for (const question of questions.slice(0, 2)) {
      expect((await SERVER.rpc("complete_ai_moderation", {
        p_room_id: room.id, p_question_id: question.id, p_status: "hidden",
        p_model: "typesafe/jev-1.13-test", p_probability: 0.99,
      })).error).toBeNull();
    }
    expect((await SERVER.rpc("set_question_status", {
      p_room_id: room.id, p_question_id: questions[1].id, p_from: ["hidden"], p_to: "approved",
    })).error).toBeNull();
    expect((await SERVER.rpc("close_room", { p_room_id: room.id, p_recipient_hash: "a".repeat(64) })).error).toBeNull();
    expect((await SERVER.from("questions").delete().eq("id", questions[2].id)).error).toBeNull();
    expect(await count(workspace.id)).toBe(4);
  });

  it("refunds a provider attempt that never returned an answer", async () => {
    const workspace = await organization();
    const room = await makeRoom(workspace.id, { moderation: "ai", aiAllowance: 2 });
    const participant = await makeParticipant(room.id);
    const question = (await ask(room.id, participant, 2)).data!;
    expect(await count(workspace.id)).toBe(1);
    const released = await SERVER.rpc("release_ai_moderation", { p_room_id: room.id, p_question_id: question.id });
    expect(released.error).toBeNull();
    expect(released.data).toMatchObject({ status: "pending", moderation_source: "person", ai_usage_day: null });
    expect(await count(workspace.id)).toBe(0);
    // Desired-state retry cannot refund the same reservation twice.
    expect((await SERVER.rpc("release_ai_moderation", { p_room_id: room.id, p_question_id: question.id })).error).toBeNull();
    expect(await count(workspace.id)).toBe(0);
  });

  it("uses UTC calendar buckets", async () => {
    const workspace = await organization();
    const room = await makeRoom(workspace.id, { moderation: "ai", aiAllowance: 1 });
    const participant = await makeParticipant(room.id);
    const yesterday = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
    expect((await SERVER.from("ai_moderation_usage").insert({ workspace_id: workspace.id, day: yesterday, count: 1 })).error).toBeNull();
    const today = await ask(room.id, participant, 1);
    expect(today.data).toMatchObject({ moderation_source: "ai" });
    expect(await count(workspace.id, yesterday)).toBe(1);
    expect(await count(workspace.id)).toBe(1);
  });

  // Round 8's Medium, performed rather than described. An AI-*approved* question
  // keeps `moderation_source='ai'` for life — `complete_ai_moderation` never
  // rewrites it — so before the fix, banning its author filed a question the
  // model had accepted under "Rejected by AI", where one Approve put it back on
  // the projector while the person was still banned. The assertions that matter
  // are the two the console reads: the recovery feed, and whether hidden can
  // still travel to approved.
  it("a ban is a person's decision, so it leaves the AI recovery list and cannot be approved back", async () => {
    const workspace = await organization();
    const room = await makeRoom(workspace.id, { moderation: "ai", aiAllowance: 5 });
    const participant = await makeParticipant(room.id);

    const asked = await ask(room.id, participant, 5);
    expect(asked.error).toBeNull();
    const question = (asked.data as { id: string }).id;
    // The model accepts it: on the wall, and still stamped `ai`.
    const decided = await SERVER.rpc("complete_ai_moderation", {
      p_room_id: room.id, p_question_id: question, p_status: "approved",
      p_model: "typesafe/jev-1.13", p_probability: 0.97,
    });
    expect(decided.error).toBeNull();
    expect(decided.data).toMatchObject({ status: "approved", moderation_source: "ai" });

    const banned = await SERVER.rpc("ban_participant", {
      p_room_id: room.id, p_participant_id: participant, p_banned_by: "test",
    });
    expect(banned.error).toBeNull();

    const rejected = await SERVER.rpc("question_feed", {
      p_room_id: room.id, p_moderator: true, p_view: "ai_rejected",
    });
    expect(rejected.error).toBeNull();
    expect(rejected.data).toEqual([]);

    // `set_question_status`'s hidden -> approved exception is scoped to rows the
    // model hid. A ban rewrote the source, so the exception no longer applies.
    const reapprove = await SERVER.rpc("set_question_status", {
      p_question_id: question, p_room_id: room.id, p_from: ["pending", "hidden"], p_to: "approved",
    });
    expect(reapprove.error?.message).toContain("question_not_moderatable");
    const still = await SERVER.from("questions").select("status,moderation_source").eq("id", question).single();
    expect(still.data).toMatchObject({ status: "hidden", moderation_source: "person" });

    // The other half, so the two assertions above are shown to discriminate
    // rather than merely to pass: a question the model really did hide is still
    // in the recovery list and still approvable. Without this, a fix that broke
    // recovery outright — or a feed that returned `[]` for its own reasons —
    // would read exactly like the fix working. It is the same state the bug
    // produced, reached honestly, and it is also the feature K2 shipped.
    const other = await makeParticipant(room.id);
    const genuine = await ask(room.id, other, 5);
    expect(genuine.error).toBeNull();
    const hiddenByModel = (genuine.data as { id: string }).id;
    expect((await SERVER.rpc("complete_ai_moderation", {
      p_room_id: room.id, p_question_id: hiddenByModel, p_status: "hidden",
      p_model: "typesafe/jev-1.13", p_probability: 0.96,
    })).error).toBeNull();
    const recoverable = await SERVER.rpc("question_feed", {
      p_room_id: room.id, p_moderator: true, p_view: "ai_rejected",
    });
    expect((recoverable.data as { id: string }[]).map(q => q.id)).toEqual([hiddenByModel]);
    expect((await SERVER.rpc("set_question_status", {
      p_question_id: hiddenByModel, p_room_id: room.id, p_from: ["pending", "hidden"], p_to: "approved",
    })).error).toBeNull();

    // And the same row once its author is banned. `20260921120002` scoped the
    // rewrite to the rows a ban changes, which left the ones the model had
    // already hidden stamped `ai` — the identical defect one row over, and one
    // the round-8 remediation made easier to reach by putting Ban on recovery
    // rows: a moderator could ban from that list and watch the row they banned
    // from stay there with the one action that undoes the ban beside it. Sent
    // back to hidden first, so the assertion is about the ban and not about
    // the status it happened to be in.
    expect((await SERVER.rpc("set_question_status", {
      p_question_id: hiddenByModel, p_room_id: room.id, p_from: ["approved"], p_to: "hidden",
    })).error).toBeNull();
    expect((await SERVER.rpc("complete_ai_moderation", {
      p_room_id: room.id, p_question_id: hiddenByModel, p_status: "hidden",
      p_model: "typesafe/jev-1.13", p_probability: 0.96,
    })).error).toBeNull();
    expect((await SERVER.from("questions").update({ moderation_source: "ai" }).eq("id", hiddenByModel)).error).toBeNull();
    const before = await SERVER.rpc("question_feed", { p_room_id: room.id, p_moderator: true, p_view: "ai_rejected" });
    expect((before.data as { id: string }[]).map(q => q.id)).toEqual([hiddenByModel]);

    expect((await SERVER.rpc("ban_participant", {
      p_room_id: room.id, p_participant_id: other, p_banned_by: "test",
    })).error).toBeNull();
    const after = await SERVER.rpc("question_feed", { p_room_id: room.id, p_moderator: true, p_view: "ai_rejected" });
    expect(after.data).toEqual([]);
    expect((await SERVER.rpc("set_question_status", {
      p_question_id: hiddenByModel, p_room_id: room.id, p_from: ["pending", "hidden"], p_to: "approved",
    })).error?.message).toContain("question_not_moderatable");
  });

  it("refuses a participant from workspace A before it can spend workspace B", async () => {
    const [a, b] = [await organization(), await organization()];
    const roomA = await makeRoom(a.id);
    const roomB = await makeRoom(b.id, { moderation: "ai", aiAllowance: 1 });
    const participantA = await makeParticipant(roomA.id);
    const crossed = await ask(roomB.id, participantA, 1);
    expect(crossed.error?.message).toContain("question_not_in_room");
    expect(await count(a.id)).toBe(0);
    expect(await count(b.id)).toBe(0);
  });

  it.runIf(Boolean(PUBLIC_KEY))("keeps usage unreachable through the browser credential", async () => {
    await publicKeyPreflight();
    const workspace = await organization();
    const browser = publicClient();
    expect((await browser.from("ai_moderation_usage").select("workspace_id")).error).not.toBeNull();
    expect((await browser.from("ai_moderation_usage").insert({
      workspace_id: workspace.id, day: new Date().toISOString().slice(0, 10), count: 1,
    })).error).not.toBeNull();
  });
});
