import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { moderationConfirmation } from "@/lib/validation";
import { REASON_TO_SKIP, SERVER, dropWorkspaces, fakeHash, makeParticipant, makeRoom, makeWorkspace,
  publicClient, publicKeyPreflight, statusOf } from "./support/project";

// Real applied development SQL/transactions and PostgREST. Fake identity and
// fixtures. Concurrent calls exercise admissible outcomes but do not control
// lock acquisition; these are not deterministic transaction interleavings.
// Requires 20260917100001_room_settings; a missing RPC fails, never skips.
describe.skipIf(REASON_TO_SKIP)("editable room settings", () => {
  const owned: string[] = [];
  async function workspace() { const w = await makeWorkspace(); owned.push(w.id); return w; }
  afterAll(() => dropWorkspaces(owned));

  async function preview(roomId: string) {
    const result = await SERVER.rpc("room_moderation_state", { p_room_id: roomId });
    expect(result.error).toBeNull();
    return moderationConfirmation.parse(result.data);
  }
  async function change(roomId: string, moderated: boolean, pendingToken: string) {
    const result = await SERVER.rpc("set_room_moderation", {
      p_room_id: roomId, p_moderated: moderated, p_pending_token: pendingToken,
    });
    expect(result.error).toBeNull();
    return result.data as unknown as { applied: boolean; confirmation?: ReturnType<typeof moderationConfirmation.parse> };
  }
  async function ask(roomId: string, participantId: string, body = "A question", requestId: string = randomUUID()) {
    const result = await SERVER.rpc("ask_question", {
      p_room_id: roomId, p_participant_id: participantId, p_body: body, p_request_id: requestId,
    });
    expect(result.error).toBeNull();
    return result.data!;
  }
  async function move(roomId: string, questionId: string, from: string, to: string) {
    const result = await SERVER.rpc("set_question_status", { p_room_id: roomId, p_question_id: questionId, p_from: [from], p_to: to });
    expect(result.error).toBeNull();
  }

  it.each(["prepared", "open", "closed"] as const)("renames %s without changing lifecycle, schedule, moderation or close receipt", async status => {
    const w = await workspace();
    const opened = await makeRoom(w.id, { moderated: true });
    if (status === "prepared") {
      expect((await SERVER.from("rooms").update({ status, opened_at: null,
        starts_at: "2026-10-01T10:00:00Z", starts_tz: "UTC" }).eq("id", opened.id)).error).toBeNull();
    } else if (status === "closed") {
      expect((await SERVER.rpc("close_room", { p_room_id: opened.id, p_recipient_hash: fakeHash() })).error).toBeNull();
    }
    const before = await SERVER.from("rooms").select("*").eq("id", opened.id).single();
    expect(before.error).toBeNull();
    const name = "<script>only text</script>";
    for (let retry = 0; retry < 2; retry++) {
      const result = await SERVER.rpc("update_room_name", { p_room_id: opened.id, p_name: name });
      expect(result.error).toBeNull();
      expect(result.data).toEqual({ ...before.data, name });
    }
    const invalid = await SERVER.rpc("update_room_name", { p_room_id: opened.id, p_name: "x".repeat(81) });
    expect(invalid.error?.code).toBe("23514");
    if (status === "closed") {
      const receipt = await SERVER.from("close_emails").select("room_name").eq("room_id", opened.id).single();
      expect(receipt.error).toBeNull();
      expect(receipt.data!.room_name).toBe(before.data!.name);
    }
  });

  it.each(["prepared", "open", "closed"] as const)("switches moderation in %s without changing lifecycle or schedule", async status => {
    const w = await workspace(), room = await makeRoom(w.id, { moderated: true });
    if (status === "prepared") expect((await SERVER.from("rooms").update({ status, opened_at: null }).eq("id", room.id)).error).toBeNull();
    if (status === "closed") expect((await SERVER.rpc("close_room", { p_room_id: room.id, p_recipient_hash: fakeHash() })).error).toBeNull();
    const before = await SERVER.from("rooms").select("*").eq("id", room.id).single();
    expect(before.error).toBeNull();
    const snapshot = await preview(room.id);
    expect(snapshot.pendingCount).toBe(0);
    expect(await change(room.id, false, snapshot.pendingToken)).toEqual({ applied: true });
    const after = await SERVER.from("rooms").select("*").eq("id", room.id).single();
    expect(after.data).toEqual({ ...before.data, moderated: false, moderation: "none" });
    expect(await change(room.id, true, snapshot.pendingToken)).toEqual({ applied: true });
  });

  it("approves exactly the acknowledged waiting set; preserves answered, hidden, approved and pinned rows", async () => {
    const w = await workspace(), room = await makeRoom(w.id, { moderated: true });
    const foreignWorkspace = await workspace(), foreignRoom = await makeRoom(foreignWorkspace.id, { moderated: true, name: "Other workspace" });
    const foreignParticipant = await makeParticipant(foreignRoom.id);
    const foreignQuestion = await ask(foreignRoom.id, foreignParticipant, "Foreign waiting question");
    const participant = await makeParticipant(room.id);
    const waiting = await ask(room.id, participant, "Waiting");
    const approved = await ask(room.id, participant, "Approved");
    const answered = await ask(room.id, participant, "Answered");
    const hidden = await ask(room.id, participant, "Hidden");
    await move(room.id, approved.id, "pending", "approved");
    await move(room.id, answered.id, "pending", "approved");
    await move(room.id, answered.id, "approved", "answered");
    await move(room.id, hidden.id, "pending", "hidden");
    expect((await SERVER.rpc("set_question_pinned", { p_room_id: room.id, p_question_id: approved.id, p_pinned: true })).error).toBeNull();
    const snapshot = await preview(room.id);
    expect(snapshot.pendingCount).toBe(1);
    expect(await change(room.id, false, snapshot.pendingToken)).toEqual({ applied: true });
    expect(await statusOf(waiting.id)).toBe("approved");
    expect(await statusOf(answered.id)).toBe("answered");
    expect(await statusOf(hidden.id)).toBe("hidden");
    expect((await SERVER.rpc("update_room_name", { p_room_id: room.id, p_name: "Local rename" })).error).toBeNull();
    expect(await statusOf(foreignQuestion.id)).toBe("pending");
    const foreignAfter = await SERVER.from("rooms").select("name,moderated").eq("id", foreignRoom.id).single();
    expect(foreignAfter.data).toEqual({ name: "Other workspace", moderated: true });
    const pinned = await SERVER.from("questions").select("pinned,status").eq("id", approved.id).single();
    expect(pinned.data).toEqual({ pinned: true, status: "approved" });
    expect((await ask(room.id, participant, "After off")).status).toBe("approved");

    await move(room.id, approved.id, "approved", "pending");
    // Retry must not silently approve a later manual send-back while already off.
    expect(await change(room.id, false, snapshot.pendingToken)).toEqual({ applied: true });
    expect(await statusOf(approved.id)).toBe("pending");
    const beforeOn = await SERVER.from("questions").select("*").eq("room_id", room.id).order("id");
    expect(await change(room.id, true, (await preview(room.id)).pendingToken)).toEqual({ applied: true });
    const afterOn = await SERVER.from("questions").select("*").eq("room_id", room.id).order("id");
    expect(afterOn.data).toEqual(beforeOn.data);
    expect((await ask(room.id, participant, "After on")).status).toBe("pending");
    expect((await ask(room.id, participant, waiting.body, waiting.request_id!)).id).toBe(waiting.id);
  });

  it("rejects both extra waiting questions and same-count replacements, with no flag or question write", async () => {
    const w = await workspace(), room = await makeRoom(w.id, { moderated: true });
    const participant = await makeParticipant(room.id);
    const first = await ask(room.id, participant, "First");
    const snapshot = await preview(room.id);
    const second = await ask(room.id, participant, "Second");
    const extra = await change(room.id, false, snapshot.pendingToken);
    expect(extra.applied).toBe(false);
    expect(extra.confirmation!.pendingCount).toBe(2);
    expect((await preview(room.id)).moderated).toBe(true);
    expect(await statusOf(first.id)).toBe("pending");
    await move(room.id, first.id, "pending", "hidden");
    const replacement = await change(room.id, false, snapshot.pendingToken);
    expect(replacement.applied).toBe(false);
    expect(replacement.confirmation!.pendingCount).toBe(1);
    expect(replacement.confirmation!.pendingToken).not.toBe(snapshot.pendingToken);
    expect(await statusOf(second.id)).toBe("pending");
    expect(await change(room.id, false, replacement.confirmation!.pendingToken)).toEqual({ applied: true });
    expect(await statusOf(first.id)).toBe("hidden");
    expect(await statusOf(second.id)).toBe("approved");
  });

  it("keeps prepared details independent from a newly confirmed moderation choice", async () => {
    const w = await workspace(), room = await makeRoom(w.id, { moderated: true });
    expect((await SERVER.from("rooms").update({ status: "prepared", opened_at: null }).eq("id", room.id)).error).toBeNull();
    await change(room.id, false, (await preview(room.id)).pendingToken);
    const edit = await SERVER.rpc("update_prepared_room", { p_room_id: room.id, p_name: "Edited", p_starts_at: "2026-10-01T10:00:00Z", p_starts_tz: "UTC" });
    expect(edit.error).toBeNull();
    expect(edit.data).toMatchObject({ moderated: false, moderation: "none", name: "Edited", starts_tz: "UTC" });
  });

  it("serializes concurrent asks against an off switch; a successful switch leaves no unapproved new ask", async () => {
    const w = await workspace(), room = await makeRoom(w.id, { moderated: true });
    const participant = await makeParticipant(room.id);
    const snapshot = await preview(room.id);
    const [question, switched] = await Promise.all([
      ask(room.id, participant, "Racing ask"), change(room.id, false, snapshot.pendingToken),
    ]);
    const current = await preview(room.id);
    if (switched.applied) {
      expect(current).toMatchObject({ moderated: false, pendingCount: 0 });
      expect(await statusOf(question.id)).toBe("approved");
    } else {
      expect(current).toMatchObject({ moderated: true, pendingCount: 1 });
      expect(switched.confirmation).toEqual(current);
      expect(await statusOf(question.id)).toBe("pending");
    }
  });

  it("a concurrent ban never lets a bulk approval resurrect banned questions", async () => {
    const w = await workspace(), room = await makeRoom(w.id, { moderated: true });
    const participant = await makeParticipant(room.id);
    const questions = await Promise.all(["One", "Two", "Three"].map(body => ask(room.id, participant, body)));
    const snapshot = await preview(room.id);
    const [ban] = await Promise.all([
      SERVER.rpc("ban_participant", { p_room_id: room.id, p_participant_id: participant, p_banned_by: "test-admin" }),
      change(room.id, false, snapshot.pendingToken),
    ]);
    expect(ban.error).toBeNull();
    for (const question of questions) expect(await statusOf(question.id)).toBe("hidden");
  });

  it("missing targets have actual PT404 and malformed confirmations cannot write", async () => {
    const id = randomUUID();
    for (const result of await Promise.all([
      SERVER.rpc("update_room_name", { p_room_id: id, p_name: "Unknown" }),
      SERVER.rpc("set_room_moderation", { p_room_id: id, p_moderated: false, p_pending_token: "a".repeat(32) }),
    ])) {
      expect(result.status).toBe(404);
      expect(result.error?.code).toBe("PT404");
      expect(result.error?.message).toBe("room_not_found");
    }
    const invalid = await SERVER.rpc("set_room_moderation", { p_room_id: id, p_moderated: false, p_pending_token: "" });
    expect(invalid.error?.message).toBe("invalid_moderation_confirmation");
  });

  it("public credentials cannot read confirmation state or mutate names/moderation", async context => {
    if (!await publicKeyPreflight()) { context.skip(); return; }
    const publicDb = publicClient();
    for (const result of await Promise.all([
      publicDb.rpc("room_moderation_state", { p_room_id: randomUUID() }),
      publicDb.rpc("update_room_name", { p_room_id: randomUUID(), p_name: "No" }),
      publicDb.rpc("set_room_moderation", { p_room_id: randomUUID(), p_moderated: false, p_pending_token: "a".repeat(32) }),
    ])) expect(result.error?.code).toBe("42501");
  });
});
