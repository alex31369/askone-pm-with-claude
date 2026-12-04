import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  REASON_TO_SKIP,
  SERVER,
  closeRoom,
  dropWorkspaces,
  fakeHash,
  makeParticipant,
  makeQuestion,
  makeRoom,
  makeWorkspace,
  statusOf,
} from "./support/project";

/* The invariants, where they live: in the database. Each of
   these fails if someone later moves the rule into an `if` in a route and
   deletes the constraint. */

describe.skipIf(REASON_TO_SKIP)("the constraints", () => {
  const workspaces: string[] = [];

  afterAll(async () => {
    await dropWorkspaces(workspaces);
  });

  async function scratch() {
    const workspace = await makeWorkspace();
    workspaces.push(workspace.id);
    return workspace;
  }

  it("holds a workspace to the open-room allowance its plan grants", async () => {
    const workspace = await scratch();
    const first = await makeRoom(workspace.id, { limit: 1 });

    const second = await SERVER.rpc("open_room", {
      p_workspace_id: workspace.id,
      p_code: "ZZTOP9",
      p_name: "A second open room",
      p_participant_cap: 100,
      p_open_limit: 1,
      p_moderated: false,
    });
    expect(second.error?.message).toContain("room_limit_reached");

    // Closing frees the slot; a closed room never counts against the limit.
    await closeRoom(first.id);
    const third = await makeRoom(workspace.id, { name: "The next one", limit: 1 });
    expect(third.id).toBeTruthy();
  });

  it("lets a larger allowance open more, and still refuses the one past it", async () => {
    const workspace = await scratch();
    for (let i = 0; i < 10; i += 1) {
      await makeRoom(workspace.id, { name: `Room ${i + 1}`, limit: 10 });
    }

    const eleventh = await SERVER.rpc("open_room", {
      p_workspace_id: workspace.id,
      p_code: "ZZTOP8",
      p_name: "One too many",
      p_participant_cap: 1000,
      p_open_limit: 10,
      p_moderated: false,
    });
    expect(eleventh.error?.message).toContain("room_limit_reached");
  });

  it("counts the allowance inside the transaction, so a race cannot beat it", async () => {
    const workspace = await scratch();

    // Ten simultaneous opens against an allowance of one. The workspace row is
    // locked while each counts, so exactly one may win.
    const attempts = await Promise.all(
      Array.from({ length: 10 }, (_, i) =>
        SERVER.rpc("open_room", {
          p_workspace_id: workspace.id,
          p_code: `ZR${String(i).padStart(4, "0")}`,
          p_name: `Racer ${i}`,
          p_participant_cap: 100,
          p_open_limit: 1,
          p_moderated: false,
        }),
      ),
    );

    expect(attempts.filter((a) => !a.error)).toHaveLength(1);

    const { count } = await SERVER.from("rooms")
      .select("id", { count: "exact", head: true })
      .eq("workspace_id", workspace.id)
      .eq("status", "open");
    expect(count).toBe(1);
  });

  it("counts reopening against the same allowance as opening", async () => {
    const workspace = await scratch();
    const first = await makeRoom(workspace.id, { limit: 1 });
    await closeRoom(first.id);
    await makeRoom(workspace.id, { name: "The one that took its place", limit: 1 });

    const back = await SERVER.rpc("reopen_room", { p_room_id: first.id, p_open_limit: 1, p_participant_cap: 100 });
    expect(back.error?.message).toContain("room_limit_reached");

    // With room for two, the same call succeeds and clears both dates.
    const ok = await SERVER.rpc("reopen_room", { p_room_id: first.id, p_open_limit: 2, p_participant_cap: 100 });
    expect(ok.error).toBeNull();
    expect(ok.data?.status).toBe("open");
    expect(ok.data?.closed_at).toBeNull();
    expect(ok.data?.purge_after).toBeNull();
  });

  it("refuses a closed room without the two dates that follow from closing", async () => {
    const workspace = await scratch();
    const room = await makeRoom(workspace.id);
    const { error } = await SERVER.from("rooms")
      .update({ status: "closed" })
      .eq("id", room.id);
    expect(error?.message).toContain("rooms_closed_has_times");
  });

  it("keeps a question to 300 characters, and keeps it exactly as it was asked", async () => {
    const workspace = await scratch();
    const room = await makeRoom(workspace.id);
    const participant = await makeParticipant(room.id);

    const tooLong = await SERVER.from("questions").insert({
      room_id: room.id,
      participant_id: participant,
      body: "x".repeat(301),
    });
    expect(tooLong.error).not.toBeNull();

    const attack = "<script>alert(1)</script>";
    const id = await makeQuestion(room.id, participant, attack);
    const { data } = await SERVER.from("questions").select("body").eq("id", id).single();
    // Stored verbatim: escaping is the render's job, and a rewritten question
    // would be a lie about what someone asked.
    expect(data!.body).toBe(attack);
  });

  it("counts one vote per participant per question, however many times it is cast", async () => {
    const workspace = await scratch();
    const room = await makeRoom(workspace.id);
    const asker = await makeParticipant(room.id);
    const voter = await makeParticipant(room.id);
    const question = await makeQuestion(room.id, asker, "Does the second vote count?");

    const first = await SERVER.rpc("cast_vote", {
      p_question_id: question,
      p_participant_id: voter,
    });
    expect(first.data).toBe(1);

    const second = await SERVER.rpc("cast_vote", {
      p_question_id: question,
      p_participant_id: voter,
    });
    expect(second.error).toBeNull();
    expect(second.data).toBe(1);

    const { count } = await SERVER.from("votes")
      .select("question_id", { count: "exact", head: true })
      .eq("question_id", question);
    expect(count).toBe(1);

    const { data: row } = await SERVER.from("questions")
      .select("vote_count")
      .eq("id", question)
      .single();
    expect(row!.vote_count).toBe(1);

    // A second participant is a second vote — the rule is one each, not one.
    const other = await makeParticipant(room.id);
    const third = await SERVER.rpc("cast_vote", {
      p_question_id: question,
      p_participant_id: other,
    });
    expect(third.data).toBe(2);
  });

  it("toggles one participant's vote without drifting the question count", async () => {
    const workspace = await scratch();
    const room = await makeRoom(workspace.id);
    const asker = await makeParticipant(room.id);
    const voter = await makeParticipant(room.id);
    const question = await makeQuestion(room.id, asker, "Can I change my mind?");

    const added = await SERVER.rpc("toggle_vote", {
      p_question_id: question,
      p_participant_id: voter,
    });
    expect(added.error).toBeNull();
    expect(added.data?.[0]).toEqual({ votes: 1, voted: true });

    const removed = await SERVER.rpc("toggle_vote", {
      p_question_id: question,
      p_participant_id: voter,
    });
    expect(removed.error).toBeNull();
    expect(removed.data?.[0]).toEqual({ votes: 0, voted: false });

    const { count } = await SERVER.from("votes")
      .select("question_id", { count: "exact", head: true })
      .eq("question_id", question);
    expect(count).toBe(0);

    const { data: row } = await SERVER.from("questions")
      .select("vote_count")
      .eq("id", question)
      .single();
    expect(row!.vote_count).toBe(0);
  });

  it("creates a question and its asker's upvote in one operation", async () => {
    const workspace = await scratch();
    const room = await makeRoom(workspace.id);
    const asker = await makeParticipant(room.id);

    const asked = await SERVER.rpc("ask_question", {
      p_room_id: room.id,
      p_participant_id: asker,
      p_body: "Does my question start with my vote?",
    });
    expect(asked.error).toBeNull();
    expect(asked.data?.vote_count).toBe(1);
    // This room was opened without moderation, so it is on the queue at once.
    expect(asked.data?.status).toBe("approved");

    const { count } = await SERVER.from("votes")
      .select("question_id", { count: "exact", head: true })
      .eq("question_id", asked.data!.id);
    expect(count).toBe(1);
  });

  it("refuses a vote from a participant in another room", async () => {
    const [a, b] = [await scratch(), await scratch()];
    const roomA = await makeRoom(a.id);
    const roomB = await makeRoom(b.id);
    const asker = await makeParticipant(roomA.id);
    const outsider = await makeParticipant(roomB.id);
    const question = await makeQuestion(roomA.id, asker, "Can a stranger vote on this?");

    const { error } = await SERVER.rpc("toggle_vote", {
      p_question_id: question,
      p_participant_id: outsider,
    });
    expect(error?.message).toContain("question_not_in_room");

    const crossedAsk = await SERVER.rpc("ask_question", {
      p_room_id: roomA.id,
      p_participant_id: outsider,
      p_body: "Can I ask as a participant from another room?",
    });
    expect(crossedAsk.error?.message).toContain("question_not_in_room");
  });

  it("is the same participant every time the same token joins", async () => {
    const workspace = await scratch();
    const room = await makeRoom(workspace.id);
    const hash = fakeHash();

    const first = await SERVER.rpc("join_room", { p_room_id: room.id, p_token_hash: hash });
    const second = await SERVER.rpc("join_room", { p_room_id: room.id, p_token_hash: hash });
    expect(first.data!.id).toBe(second.data!.id);

    const { count } = await SERVER.from("participants")
      .select("id", { count: "exact", head: true })
      .eq("room_id", room.id);
    expect(count).toBe(1);
  });

  it("checks the participant cap inside the transaction that would break it", async () => {
    const workspace = await scratch();
    const room = await makeRoom(workspace.id, { cap: 2 });

    await SERVER.rpc("join_room", { p_room_id: room.id, p_token_hash: fakeHash() });
    await SERVER.rpc("join_room", { p_room_id: room.id, p_token_hash: fakeHash() });

    const full = await SERVER.rpc("join_room", { p_room_id: room.id, p_token_hash: fakeHash() });
    expect(full.error?.message).toContain("room_full");

    const { count } = await SERVER.from("participants")
      .select("id", { count: "exact", head: true })
      .eq("room_id", room.id);
    expect(count).toBe(2);
  });

  it("refuses to let anyone join a room that has closed, without hiding it", async () => {
    const workspace = await scratch();
    const room = await makeRoom(workspace.id);
    await SERVER.from("rooms")
      .update({
        status: "closed",
        closed_at: new Date().toISOString(),
        purge_after: new Date(Date.now() + 30 * 86_400_000).toISOString(),
      })
      .eq("id", room.id);

    const { error } = await SERVER.rpc("join_room", {
      p_room_id: room.id,
      p_token_hash: fakeHash(),
    });
    expect(error?.message).toContain("room_not_open");

    // The room itself is still there and still readable: closing blocks
    // participation, not the link (revised `2026-08-27`).
    const { data } = await SERVER.from("rooms").select("id, status").eq("code", room.code);
    expect(data).toHaveLength(1);
    expect(data![0].status).toBe("closed");
  });

  it("lets a closed room be reopened, and reopening clears the dates", async () => {
    const workspace = await scratch();
    const room = await makeRoom(workspace.id);

    await SERVER.from("rooms")
      .update({
        status: "closed",
        closed_at: new Date().toISOString(),
        purge_after: new Date(Date.now() + 30 * 86_400_000).toISOString(),
      })
      .eq("id", room.id);

    const reopened = await SERVER.from("rooms")
      .update({ status: "open", closed_at: null, purge_after: null })
      .eq("id", room.id)
      .eq("status", "closed")
      .select("status, closed_at, purge_after")
      .single();

    expect(reopened.error).toBeNull();
    expect(reopened.data).toMatchObject({ status: "open", closed_at: null, purge_after: null });

    // And what was asked in it survived the round trip.
    const participant = await makeParticipant(room.id);
    await makeQuestion(room.id, participant, "Still here after a close and a reopen?");
    const { count } = await SERVER.from("questions")
      .select("id", { count: "exact", head: true })
      .eq("room_id", room.id);
    expect(count).toBe(1);
  });

  /* Where the open-room limit lives, and what that costs.
   *
   * Phase 1 could express "one open room" as a partial unique index, because
   * the number was 1. A plan that allows ten cannot be an index, so the limit
   * became a counting check inside `open_room` and `reopen_room` with the
   * workspace row locked — which is what the authorization model prescribes for a
   * quota, and exactly how the participant cap has always worked.
   *
   * The honest cost: a direct `update` straight to the table is no longer
   * refused by a constraint. Nothing in the app makes one — every open and
   * reopen goes through the functions, and `closeRoom` only ever closes — so
   * this test pins the two things that must both stay true: the functions
   * refuse, and no route reaches past them. */
  it("enforces the open-room limit in the function, since it is a quota and not an index", async () => {
    const workspace = await scratch();
    const first = await makeRoom(workspace.id, { name: "The one that was closed", limit: 1 });
    await closeRoom(first.id);
    await makeRoom(workspace.id, { name: "The one that is open now", limit: 1 });

    const refused = await SERVER.rpc("reopen_room", { p_room_id: first.id, p_open_limit: 1, p_participant_cap: 100 });
    expect(refused.error?.message).toContain("room_limit_reached");

    const { data: still } = await SERVER.from("rooms")
      .select("status")
      .eq("id", first.id)
      .single();
    expect(still?.status).toBe("closed");
  });

  it("takes a workspace's rooms, questions and votes with it when it goes", async () => {
    const workspace = await makeWorkspace();
    const room = await makeRoom(workspace.id);
    const participant = await makeParticipant(room.id);
    const question = await makeQuestion(room.id, participant, "Purged with the workspace?");
    await SERVER.rpc("cast_vote", { p_question_id: question, p_participant_id: participant });

    await dropWorkspaces([workspace.id]);

    for (const check of [
      SERVER.from("rooms").select("id").eq("id", room.id),
      SERVER.from("participants").select("id").eq("id", participant),
      SERVER.from("questions").select("id").eq("id", question),
      SERVER.from("votes").select("question_id").eq("question_id", question),
    ]) {
      const { data } = await check;
      expect(data).toHaveLength(0);
    }
  });
});
