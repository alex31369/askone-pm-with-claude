import { afterAll, describe, expect, it } from "vitest";
import {
  REASON_TO_SKIP,
  SERVER,
  dropWorkspaces,
  fakeHash,
  makeParticipant,
  makeQuestion,
  makeRoom,
  makeWorkspace,
  statusOf,
} from "./support/project";

/* Moderation and bans, where they are actually enforced: in the database.
   The routes decide *who* may call these; what these tests
   pin is that the calls themselves cannot be talked into the wrong answer.

   A question asked into an organization's room is `pending`
   until a moderator approves it, an approved one can be sent back, and a banned
   participant is out of every room the workspace owns. */

describe.skipIf(REASON_TO_SKIP)("moderation and bans", () => {
  const workspaces: string[] = [];

  afterAll(async () => {
    await dropWorkspaces(workspaces);
  });

  /* Every workspace is an organization; what decides whether a
     room holds questions is the choice its host made when opening it, stored on
     the row. So these tests differ by `moderated`, never by workspace kind. */
  async function organization() {
    const workspace = await makeWorkspace();
    workspaces.push(workspace.id);
    return workspace;
  }

  async function ask(roomId: string, participantId: string, body: string) {
    const { data, error } = await SERVER.rpc("ask_question", {
      p_room_id: roomId,
      p_participant_id: participantId,
      p_body: body,
    });
    if (error) throw error;
    return data!;
  }

  /* ── what a room does with a new question ─────────────────────────────── */

  /* The whole of the toggle, in one workspace: two rooms, opened differently,
     behaving differently — and neither able to change its mind, because the
     answer is a column on the row rather than something derived on read. */
  it("holds a question back in a moderated room and lets it straight through otherwise", async () => {
    const org = await organization();

    const held = await makeRoom(org.id, { moderated: true });
    const asker = await makeParticipant(held.id);
    const waiting = await ask(held.id, asker, "Does this wait for a moderator?");
    expect(waiting.status).toBe("pending");

    const open = await makeRoom(org.id, { moderated: false, name: "Same workspace, open queue" });
    const other = await makeParticipant(open.id);
    const through = await ask(open.id, other, "Does this go straight up?");
    expect(through.status).toBe("approved");
  });

  it("gives a held question its asker's vote anyway, so approving does not lose it", async () => {
    const org = await organization();
    const room = await makeRoom(org.id, { moderated: true });
    const asker = await makeParticipant(room.id);
    const question = await ask(room.id, asker, "Do I keep my own upvote while I wait?");

    expect(question.vote_count).toBe(1);
    const { count } = await SERVER.from("votes")
      .select("question_id", { count: "exact", head: true })
      .eq("question_id", question.id);
    expect(count).toBe(1);
  });

  /* ── the three transitions ────────────────────────────────────────────── */

  it("moves a question through the three transitions the product has", async () => {
    const org = await organization();
    const room = await makeRoom(org.id, { moderated: true });
    const asker = await makeParticipant(room.id);
    const question = await ask(room.id, asker, "Approve me, then change your mind.");

    const approved = await SERVER.rpc("set_question_status", {
      p_question_id: question.id,
      p_room_id: room.id,
      p_from: ["pending"],
      p_to: "approved",
    });
    expect(approved.error).toBeNull();
    expect(approved.data?.status).toBe("approved");

    const back = await SERVER.rpc("set_question_status", {
      p_question_id: question.id,
      p_room_id: room.id,
      p_from: ["approved"],
      p_to: "pending",
    });
    expect(back.error).toBeNull();
    expect(back.data?.status).toBe("pending");

    const rejected = await SERVER.rpc("set_question_status", {
      p_question_id: question.id,
      p_room_id: room.id,
      p_from: ["pending"],
      p_to: "hidden",
    });
    expect(rejected.error).toBeNull();
    expect(await statusOf(question.id)).toBe("hidden");
  });

  it("refuses a transition the question is not in a state to make", async () => {
    const org = await organization();
    const room = await makeRoom(org.id, { moderated: true });
    const asker = await makeParticipant(room.id);
    const question = await ask(room.id, asker, "Approve me twice?");

    await SERVER.rpc("set_question_status", {
      p_question_id: question.id,
      p_room_id: room.id,
      p_from: ["pending"],
      p_to: "approved",
    });

    // Two moderators pressing Approve on the same row: the second is refused
    // rather than silently repeating the first.
    const again = await SERVER.rpc("set_question_status", {
      p_question_id: question.id,
      p_room_id: room.id,
      p_from: ["pending"],
      p_to: "approved",
    });
    expect(again.error?.message).toContain("question_not_moderatable");
  });

  it("refuses to moderate a question that belongs to another room", async () => {
    const org = await organization();
    const mine = await makeRoom(org.id, { moderated: true });
    const theirs = await makeRoom(org.id, { moderated: true, name: "Someone else's room" });
    const asker = await makeParticipant(theirs.id);
    const question = await ask(theirs.id, asker, "Can a neighbour moderate me?");

    // The caller has proved a permission on `mine`; naming the room is what
    // stops that permission reaching a question in another one.
    const crossed = await SERVER.rpc("set_question_status", {
      p_question_id: question.id,
      p_room_id: mine.id,
      p_from: ["pending"],
      p_to: "approved",
    });
    expect(crossed.error?.message).toContain("question_not_moderatable");
    expect(await statusOf(question.id)).toBe("pending");
  });

  /* ── bans ─────────────────────────────────────────────────────────────── */

  it("bans a participant, takes their questions down, and refuses them the room", async () => {
    const org = await organization();
    const room = await makeRoom(org.id, { moderated: true });
    const token = fakeHash();
    const participant = await makeParticipant(room.id, token);
    const first = await ask(room.id, participant, "A question that will come down.");
    const second = await ask(room.id, participant, "And another one.");

    const banned = await SERVER.rpc("ban_participant", {
      p_room_id: room.id,
      p_participant_id: participant,
      p_banned_by: "user_test_moderator",
    });
    expect(banned.error).toBeNull();
    expect(Date.parse(banned.data!)).toBeGreaterThan(Date.now() + 23 * 60 * 60 * 1000);

    expect(await statusOf(first.id)).toBe("hidden");
    expect(await statusOf(second.id)).toBe("hidden");

    // The ban is the row `join_room` checks, so every later action fails at the
    // door rather than in a route that might forget to ask.
    const rejoin = await SERVER.rpc("join_room", {
      p_room_id: room.id,
      p_token_hash: token,
    });
    expect(rejoin.error?.message).toContain("participant_banned");
  });

  it("bans across every room the workspace owns, not just the one they were in", async () => {
    const org = await organization();
    const first = await makeRoom(org.id, { name: "Where it happened" });
    const second = await makeRoom(org.id, { name: "The next session" });
    const token = fakeHash();
    const participant = await makeParticipant(first.id, token);

    await SERVER.rpc("ban_participant", {
      p_room_id: first.id,
      p_participant_id: participant,
      p_banned_by: "user_test_moderator",
    });

    // A new room, a token that has never been seen in it — and still refused.
    const elsewhere = await SERVER.rpc("join_room", {
      p_room_id: second.id,
      p_token_hash: token,
    });
    expect(elsewhere.error?.message).toContain("participant_banned");
  });

  it("does not let one workspace's ban reach another workspace's room", async () => {
    const [a, b] = [await organization(), await organization()];
    const roomA = await makeRoom(a.id);
    const roomB = await makeRoom(b.id);
    const token = fakeHash();
    const participant = await makeParticipant(roomA.id, token);

    await SERVER.rpc("ban_participant", {
      p_room_id: roomA.id,
      p_participant_id: participant,
      p_banned_by: "user_test_moderator",
    });

    const stillWelcome = await SERVER.rpc("join_room", {
      p_room_id: roomB.id,
      p_token_hash: token,
    });
    expect(stillWelcome.error).toBeNull();
    expect(stillWelcome.data?.id).toBeTruthy();
  });

  it("re-banning keeps one row and restarts the full 24-hour window", async () => {
    const org = await organization();
    const room = await makeRoom(org.id);
    const participant = await makeParticipant(room.id);
    await makeQuestion(room.id, participant, "Only taken down once.");

    const first = await SERVER.rpc("ban_participant", {
      p_room_id: room.id,
      p_participant_id: participant,
      p_banned_by: "user_test_moderator",
    });
    const shortened = new Date(Date.now() + 60 * 60 * 1000).toISOString();
    const shortenedStart = new Date(Date.parse(shortened) - 24 * 60 * 60 * 1000).toISOString();
    expect((await SERVER.from("participant_bans").update({ banned_at: shortenedStart, expires_at: shortened })
      .eq("workspace_id", org.id)).error).toBeNull();
    const second = await SERVER.rpc("ban_participant", {
      p_room_id: room.id,
      p_participant_id: participant,
      p_banned_by: "user_test_moderator",
    });

    expect(first.error).toBeNull();
    expect(second.error).toBeNull();
    expect(Date.parse(second.data!)).toBeGreaterThan(Date.parse(shortened) + 22 * 60 * 60 * 1000);

    const restarted = await SERVER.from("participant_bans").select("banned_at,expires_at")
      .eq("workspace_id", org.id).single();
    expect(restarted.error).toBeNull();
    expect(Date.parse(restarted.data!.expires_at) - Date.parse(restarted.data!.banned_at)).toBe(24 * 60 * 60 * 1000);

    const { count } = await SERVER.from("participant_bans")
      .select("token_hash", { count: "exact", head: true })
      .eq("workspace_id", org.id);
    expect(count).toBe(1);
  });

  it("takes the bans with the workspace when it goes", async () => {
    const org = await makeWorkspace();
    const room = await makeRoom(org.id);
    const participant = await makeParticipant(room.id);
    await SERVER.rpc("ban_participant", {
      p_room_id: room.id,
      p_participant_id: participant,
      p_banned_by: "user_test_moderator",
    });

    await dropWorkspaces([org.id]);

    const { count } = await SERVER.from("participant_bans")
      .select("token_hash", { count: "exact", head: true })
      .eq("workspace_id", org.id);
    expect(count).toBe(0);
  });

  /* ── what the counts mean once a room moderates ───────────────────────── */

  it("counts a held question as waiting, and only an approved one as a question", async () => {
    const org = await organization();
    const room = await makeRoom(org.id, { moderated: true });
    const asker = await makeParticipant(room.id);
    const held = await ask(room.id, asker, "Still waiting.");
    await ask(room.id, asker, "Also waiting.");

    const waiting = await stats(room.id);
    expect(waiting?.waiting_count).toBe(2);
    // `question_count` is what a participant can see, so neither is in it yet.
    expect(waiting?.question_count).toBe(0);

    await SERVER.rpc("set_question_status", {
      p_question_id: held.id,
      p_room_id: room.id,
      p_from: ["pending"],
      p_to: "approved",
    });

    const after = await stats(room.id);
    expect(after?.waiting_count).toBe(1);
    expect(after?.question_count).toBe(1);
  });

  async function stats(roomId: string) {
    const { data, error } = await SERVER.from("room_stats")
      .select("question_count, waiting_count")
      .eq("room_id", roomId)
      .single();
    if (error) throw error;
    return data;
  }
});
