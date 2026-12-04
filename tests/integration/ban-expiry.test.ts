import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { REASON_TO_SKIP, SERVER, dropWorkspaces, fakeHash, makeParticipant, makeQuestion, makeRoom, makeWorkspace } from "./support/project";
import { accepted, answer, makeSurvey, manage, SURVEYS } from "./support/surveys";

// Real development transactions. This enumerates every current ban consumer:
// join_room, the lock_participant callers, and public_room_snapshot.
describe.skipIf(REASON_TO_SKIP)("J2 temporary bans", () => {
  const owned: string[] = [];
  afterAll(() => dropWorkspaces(owned));

  it("writes a 24-hour duration, enforces a positive window, and keeps the ban workspace-scoped", async () => {
    const a = await makeWorkspace(), b = await makeWorkspace(); owned.push(a.id, b.id);
    const roomA = await makeRoom(a.id), roomB = await makeRoom(b.id), token = fakeHash();
    const actor = await makeParticipant(roomA.id, token);
    const expiry = accepted<string>(await SERVER.rpc("ban_participant", {
      p_room_id: roomA.id, p_participant_id: actor, p_banned_by: "temporary-ban-test",
    }), "ban returns its database expiry");
    const row = accepted<{ banned_at: string; expires_at: string }>(await SERVER.from("participant_bans")
      .select("banned_at,expires_at").eq("workspace_id", a.id).eq("token_hash", token).single(), "stored ban window");
    expect(row.expires_at).toBe(expiry);
    expect(Date.parse(row.expires_at) - Date.parse(row.banned_at)).toBe(24 * 60 * 60 * 1000);
    const invalidWindow = await SERVER.from("participant_bans")
      .update({ expires_at: row.banned_at }).eq("workspace_id", a.id).eq("token_hash", token);
    expect(invalidWindow.error?.code).toBe("23514");
    expect(invalidWindow.error?.message).toContain("participant_bans_positive_window");
    expect((await SERVER.rpc("join_room", { p_room_id: roomA.id, p_token_hash: token })).error?.message)
      .toMatch(/^participant_banned:\d{4}-\d{2}-\d{2}/);
    expect((await SERVER.rpc("join_room", { p_room_id: roomB.id, p_token_hash: token })).error).toBeNull();
  });

  it("treats a retained expired row as absent for admission, every participant write, and the public read", async () => {
    const workspace = await makeWorkspace(); owned.push(workspace.id);
    const room = await makeRoom(workspace.id), token = fakeHash();
    const actor = await makeParticipant(room.id, token);
    accepted(await SERVER.rpc("ban_participant", {
      p_room_id: room.id, p_participant_id: actor, p_banned_by: "temporary-ban-test",
    }), "active ban fixture");
    expect((await SERVER.from("participant_bans").update({
      banned_at: "2026-09-17T00:00:00Z", expires_at: "2026-09-18T00:00:00Z",
    })
      .eq("workspace_id", workspace.id).eq("token_hash", token)).error).toBeNull();

    expect((await SERVER.rpc("join_room", { p_room_id: room.id, p_token_hash: token })).error).toBeNull();
    const asked = await SERVER.rpc("ask_question", {
      p_room_id: room.id, p_participant_id: actor, p_body: "The expired ban lets me ask", p_request_id: randomUUID(),
    });
    expect(asked.error).toBeNull();
    expect((await SERVER.rpc("set_participant_name", {
      p_room_id: room.id, p_participant_id: actor, p_name: "Back tomorrow",
    })).error).toBeNull();
    const other = await makeParticipant(room.id), votable = await makeQuestion(room.id, other, "Can this visitor vote?");
    expect((await SERVER.rpc("set_vote", {
      p_question_id: votable, p_participant_id: actor, p_voted: true,
    })).error).toBeNull();

    const choice = await makeSurvey(room.id);
    accepted(await manage("launch_survey", choice), "launch choice after expiry");
    accepted(await answer(choice.id, actor, [choice.options[0].id]), "choice answer after expiry");
    accepted(await manage("close_survey", choice), "close choice fixture");
    const cloud = await makeSurvey(room.id, { p_kind: "word_cloud", p_mode: null, p_options: [] });
    accepted(await manage("launch_survey", cloud), "launch cloud after expiry");
    accepted(await SURVEYS.rpc("answer_word_cloud", {
      p_survey_id: cloud.id, p_participant_id: actor, p_text: "Returned",
    }), "word-cloud answer after expiry");

    const snapshot = accepted<{ banned: boolean; bannedUntil: string | null; survey: unknown }>(await SURVEYS.rpc("public_room_snapshot", {
      p_code: room.code, p_token_hash: token,
    }), "public snapshot after expiry");
    expect(snapshot).toMatchObject({ banned: false, bannedUntil: null });
    expect(snapshot.survey).not.toBeNull();
  });
});
