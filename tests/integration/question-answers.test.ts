import { afterAll, describe, expect, it } from "vitest";
import { REASON_TO_SKIP, SERVER, dropWorkspaces, fakeHash, makeParticipant, makeQuestion, makeRoom, makeWorkspace } from "./support/project";

describe.skipIf(REASON_TO_SKIP)("host question comments", () => {
  const workspaces: string[] = [];
  async function room() {
    const workspace = await makeWorkspace();
    workspaces.push(workspace.id);
    const made = await makeRoom(workspace.id, { moderated: true });
    const participant = await makeParticipant(made.id);
    return { ...made, workspace, participant };
  }
  afterAll(async () => { await dropWorkspaces(workspaces); });

  it("saves a comment without changing an approved question's status or pin", async () => {
    const made = await room();
    const question = await makeQuestion(made.id, made.participant, "What is the decision?");
    expect((await SERVER.rpc("set_question_pinned", {
      p_room_id: made.id, p_question_id: question, p_pinned: true,
    })).error).toBeNull();

    const saved = await SERVER.rpc("save_question_answer", {
      p_room_id: made.id,
      p_question_id: question,
      p_answer: "Ship the smaller change first.\nMeasure it for one week.",
    });
    expect(saved.error).toBeNull();
    expect(saved.data).toMatchObject({
      status: "approved",
      pinned: true,
      answer_body: "Ship the smaller change first.\nMeasure it for one week.",
    });
    expect(saved.data?.answered_at).toBeTruthy();
  });

  it("saves and marks answered in one transaction when asked, and unpins", async () => {
    const made = await room();
    const question = await makeQuestion(made.id, made.participant, "Can this be recorded and closed?");
    await SERVER.rpc("set_question_pinned", { p_room_id: made.id, p_question_id: question, p_pinned: true });

    const saved = await SERVER.rpc("save_question_answer", {
      p_room_id: made.id,
      p_question_id: question,
      p_answer: "Yes, both changes commit together.",
      p_mark_answered: true,
    });
    expect(saved.error).toBeNull();
    expect(saved.data).toMatchObject({
      status: "answered",
      pinned: false,
      answer_body: "Yes, both changes commit together.",
    });
  });

  it("clears the comment without changing answered status", async () => {
    const made = await room();
    const question = await makeQuestion(made.id, made.participant, "Was this answered aloud?");
    await SERVER.rpc("save_question_answer", {
      p_room_id: made.id, p_question_id: question, p_answer: "A temporary note.", p_mark_answered: true,
    });

    const cleared = await SERVER.rpc("save_question_answer", {
      p_room_id: made.id, p_question_id: question, p_answer: "   ",
    });
    expect(cleared.error).toBeNull();
    expect(cleared.data).toMatchObject({ status: "answered", answer_body: null, answered_at: null });
  });

  it("keeps the comment and its save time when Mark unanswered changes status", async () => {
    const made = await room();
    const question = await makeQuestion(made.id, made.participant, "Is this settled?");
    const saved = await SERVER.rpc("save_question_answer", {
      p_room_id: made.id, p_question_id: question, p_answer: "Settled: we ship on Thursday.", p_mark_answered: true,
    });
    const answeredAt = saved.data?.answered_at;

    const back = await SERVER.rpc("set_question_status", {
      p_question_id: question, p_room_id: made.id, p_from: ["answered"], p_to: "approved",
    });
    expect(back.error).toBeNull();
    expect(back.data).toMatchObject({
      status: "approved",
      answer_body: "Settled: we ship on Thursday.",
      answered_at: answeredAt,
    });
  });

  it("refuses edits while pending and leaves a retained comment unchanged", async () => {
    const made = await room();
    const question = await makeQuestion(made.id, made.participant, "Needs another look?");
    const saved = await SERVER.rpc("save_question_answer", {
      p_room_id: made.id, p_question_id: question, p_answer: "Keep this while it waits.",
    });
    const answeredAt = saved.data?.answered_at;
    await SERVER.rpc("set_question_status", {
      p_question_id: question, p_room_id: made.id, p_from: ["approved"], p_to: "pending",
    });

    const refused = await SERVER.rpc("save_question_answer", {
      p_room_id: made.id, p_question_id: question, p_answer: "This must not replace it.",
    });
    expect(refused.error?.code).toBe("P0002");
    expect(refused.error?.message).toContain("question_not_commentable");
    const unchanged = await SERVER.from("questions").select("status,answer_body,answered_at,pinned").eq("id", question).single();
    expect(unchanged.data).toEqual({
      status: "pending",
      answer_body: "Keep this while it waits.",
      answered_at: answeredAt,
      pinned: false,
    });
  });

  it("enforces the limit and refuses hidden and cross-room questions", async () => {
    const a = await room(), b = await room();
    const question = await makeQuestion(a.id, a.participant, "Bounded?");
    expect((await SERVER.rpc("save_question_answer", {
      p_room_id: a.id, p_question_id: question, p_answer: "x".repeat(1000),
    })).error).toBeNull();
    expect((await SERVER.rpc("save_question_answer", {
      p_room_id: a.id, p_question_id: question, p_answer: "x".repeat(1001),
    })).error?.message).toContain("answer_too_long");
    expect((await SERVER.rpc("save_question_answer", {
      p_room_id: b.id, p_question_id: question, p_answer: "Crossed",
    })).error?.message).toContain("question_not_moderatable");

    await SERVER.rpc("set_question_status", {
      p_room_id: a.id, p_question_id: question, p_from: ["approved"], p_to: "hidden",
    });
    const hidden = await SERVER.rpc("save_question_answer", {
      p_room_id: a.id, p_question_id: question, p_answer: "Hidden edit",
    });
    expect(hidden.error?.code).toBe("P0002");
    expect(hidden.error?.message).toContain("question_not_moderatable");
  });

  it("carries an approved question's comment in the public active view for another visitor", async () => {
    const made = await room();
    const question = await makeQuestion(made.id, made.participant, "What should everyone know now?");
    await SERVER.rpc("save_question_answer", {
      p_room_id: made.id, p_question_id: question, p_answer: "This remains an open question.",
    });

    const snapshot = await SERVER.rpc("public_room_snapshot", {
      p_code: made.code, p_token_hash: fakeHash(), p_view: "active", p_sort: "top", p_limit: 50,
    });
    expect(snapshot.error).toBeNull();
    expect((snapshot.data as { questions: { id: string; status: string; answer_body: string | null }[] }).questions)
      .toContainEqual(expect.objectContaining({
        id: question, status: "approved", answer_body: "This remains an open question.",
      }));
  });

  it("withholds a hidden comment from public feeds, projector reads, and export rows", async () => {
    const made = await room();
    const question = await makeQuestion(made.id, made.participant, "Should this disappear?");
    await SERVER.rpc("save_question_answer", { p_room_id: made.id, p_question_id: question, p_answer: "Yes." });
    await SERVER.rpc("set_question_status", {
      p_room_id: made.id, p_question_id: question, p_from: ["approved"], p_to: "hidden",
    });
    const snapshot = await SERVER.rpc("public_room_snapshot", {
      p_code: made.code, p_token_hash: fakeHash(), p_sort: "top", p_limit: 50,
    });
    expect((snapshot.data as { questions: { id: string }[] }).questions).toEqual([]);
    const projector = await SERVER.rpc("question_feed", {
      p_room_id: made.id, p_moderator: false, p_sort: "top", p_limit: 8,
    });
    expect(projector.data).toEqual([]);
    const exported = await SERVER.from("questions").select("id,answer_body").eq("room_id", made.id)
      .in("status", ["pending", "approved", "answered"]);
    expect(exported.data).toEqual([]);
  });

  it("takes a question and its retained comment off every feed in the ban transaction", async () => {
    const made = await room();
    const question = await makeQuestion(made.id, made.participant, "Removed with me?");
    await SERVER.rpc("save_question_answer", {
      p_room_id: made.id, p_question_id: question, p_answer: "Removed too.", p_mark_answered: true,
    });
    await SERVER.rpc("ban_participant", {
      p_room_id: made.id, p_participant_id: made.participant, p_banned_by: "host",
    });
    const row = await SERVER.from("questions").select("status,answer_body").eq("id", question).single();
    expect(row.data).toEqual({ status: "hidden", answer_body: "Removed too." });
    const feed = await SERVER.rpc("question_feed", {
      p_room_id: made.id, p_moderator: true, p_sort: "top", p_limit: 50,
    });
    expect(feed.data).toEqual([]);
  });

  it("separates the moderator's active queue from answered history before pagination", async () => {
    const made = await room();
    const active = await makeQuestion(made.id, made.participant, "Still needs an answer");
    const answered = await makeQuestion(made.id, made.participant, "Already handled");
    expect((await SERVER.rpc("save_question_answer", {
      p_room_id: made.id, p_question_id: answered, p_answer: "Done.", p_mark_answered: true,
    })).error).toBeNull();

    const queue = await SERVER.rpc("question_feed", {
      p_room_id: made.id, p_moderator: true, p_view: "queue", p_sort: "top", p_limit: 50,
    });
    expect((queue.data as { id: string }[]).map(row => row.id)).toEqual([active]);
    const history = await SERVER.rpc("question_feed", {
      p_room_id: made.id, p_moderator: true, p_view: "answered", p_sort: "top", p_limit: 50,
    });
    expect((history.data as { id: string }[]).map(row => row.id)).toEqual([answered]);
    const audience = await SERVER.rpc("question_feed", {
      p_room_id: made.id, p_moderator: false, p_view: "active", p_sort: "top", p_limit: 50,
    });
    expect((audience.data as { id: string }[]).map(row => row.id)).toEqual([active]);
    const stats = await SERVER.from("room_stats").select("answered_count").eq("room_id", made.id).single();
    expect(stats.data?.answered_count).toBe(1);
  });

  it("keeps the six-argument moderator feed backward-compatible by returning answered questions", async () => {
    const made = await room();
    const answered = await makeQuestion(made.id, made.participant, "Visible during deployment");
    expect((await SERVER.rpc("save_question_answer", {
      p_room_id: made.id, p_question_id: answered, p_answer: "Still in the default feed.", p_mark_answered: true,
    })).error).toBeNull();

    const legacyDefault = await SERVER.rpc("question_feed", {
      p_room_id: made.id, p_participant_id: made.participant, p_moderator: true,
      p_sort: "top", p_after: null, p_limit: 50,
    });
    expect(legacyDefault.error).toBeNull();
    expect((legacyDefault.data as { id: string }[]).map(row => row.id)).toEqual([answered]);
  });

  it("snapshots an approved question's comment into the close email attachment", async () => {
    const made = await room();
    const question = await makeQuestion(made.id, made.participant, "What was agreed?");
    await SERVER.rpc("save_question_answer", {
      p_room_id: made.id, p_question_id: question, p_answer: "The documented comment.",
    });
    const receipt = await SERVER.rpc("close_room", {
      p_room_id: made.id, p_recipient_hash: fakeHash(),
    });
    expect(receipt.error).toBeNull();
    expect(receipt.data?.questions).toEqual([
      expect.objectContaining({ body: "What was agreed?", answer_body: "The documented comment." }),
    ]);
  });
});
