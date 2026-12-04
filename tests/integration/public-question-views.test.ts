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
} from "./support/project";

type FeedRow = {
  id: string;
  status: string;
  answer_body: string | null;
  participant_id: string | null;
};

type Snapshot = {
  questions: FeedRow[];
  answeredCount?: number;
};

describe.skipIf(REASON_TO_SKIP)("public live and answered question views", () => {
  const workspaces: string[] = [];

  async function fixture() {
    const workspace = await makeWorkspace();
    const foreignWorkspace = await makeWorkspace();
    workspaces.push(workspace.id, foreignWorkspace.id);

    const room = await makeRoom(workspace.id, { moderated: true });
    const foreignRoom = await makeRoom(foreignWorkspace.id, { moderated: true });
    const ownHash = fakeHash();
    const otherHash = fakeHash();
    const foreignHash = fakeHash();
    const own = await makeParticipant(room.id, ownHash);
    const other = await makeParticipant(room.id, otherHash);
    await makeParticipant(foreignRoom.id, foreignHash);

    const approved = await makeQuestion(room.id, own, "Approved for everyone");
    const ownPending = await makeQuestion(room.id, own, "Mine while it waits");
    const otherPending = await makeQuestion(room.id, other, "Another visitor's waiting question");
    const answered = await makeQuestion(room.id, other, "Already answered");
    const held = await SERVER.from("questions").update({ status: "pending" }).in("id", [ownPending, otherPending]);
    if (held.error) throw held.error;
    const saved = await SERVER.rpc("save_question_answer", {
      p_room_id: room.id,
      p_question_id: answered,
      p_answer: "The host's comment.",
      p_mark_answered: true,
    });
    if (saved.error) throw saved.error;

    return { room, own, ownHash, foreignHash, approved, ownPending, otherPending, answered };
  }

  afterAll(async () => { await dropWorkspaces(workspaces); });

  it("never exposes another visitor's pending row by view parameter, cursor, or public code", async () => {
    const made = await fixture();

    const active = await SERVER.rpc("question_feed", {
      p_room_id: made.room.id,
      p_participant_id: made.own,
      p_moderator: false,
      p_view: "active",
      p_sort: "recent",
      p_limit: 50,
    });
    expect(active.error).toBeNull();
    expect((active.data as FeedRow[]).map(row => row.id)).toEqual(expect.arrayContaining([made.approved, made.ownPending]));
    expect((active.data as FeedRow[]).map(row => row.id)).not.toContain(made.otherPending);
    expect((active.data as FeedRow[]).every(row => row.participant_id === null)).toBe(true);

    const moderatorOnly = await SERVER.rpc("question_feed", {
      p_room_id: made.room.id,
      p_participant_id: made.own,
      p_moderator: false,
      p_view: "queue",
      p_sort: "recent",
      p_limit: 50,
    });
    expect(moderatorOnly.error?.message).toContain("invalid_question_view");

    const publicQueue = await SERVER.rpc("public_room_snapshot", {
      p_code: made.room.code,
      p_token_hash: made.ownHash,
      p_view: "queue",
    });
    expect(publicQueue.error?.message).toContain("invalid_question_view");

    const forgedCursor = await SERVER.rpc("question_feed", {
      p_room_id: made.room.id,
      p_participant_id: made.own,
      p_moderator: false,
      p_view: "active",
      p_sort: "recent",
      p_after: { time: "-9999999999", id: "00000000-0000-0000-0000-000000000000" },
      p_limit: 50,
    });
    expect(forgedCursor.error).toBeNull();
    expect((forgedCursor.data as FeedRow[]).map(row => row.id)).not.toContain(made.otherPending);

    const ownUrl = await SERVER.rpc("public_room_snapshot", {
      p_code: made.room.code,
      p_token_hash: made.ownHash,
      p_view: "active",
    });
    expect(ownUrl.error).toBeNull();
    expect((ownUrl.data as Snapshot).questions.map(row => row.id)).toEqual(expect.arrayContaining([made.approved, made.ownPending]));
    expect((ownUrl.data as Snapshot).questions.map(row => row.id)).not.toContain(made.otherPending);

    const crossWorkspaceToken = await SERVER.rpc("public_room_snapshot", {
      p_code: made.room.code,
      p_token_hash: made.foreignHash,
      p_view: "active",
    });
    expect(crossWorkspaceToken.error).toBeNull();
    expect((crossWorkspaceToken.data as Snapshot).questions.map(row => row.id)).toEqual([made.approved]);
  });

  it("separates before pagination, returns the host comment, and retries as the same read", async () => {
    const made = await fixture();

    const live = await SERVER.rpc("public_room_snapshot", {
      p_code: made.room.code,
      p_token_hash: made.ownHash,
      p_sort: "top",
      p_limit: 1,
      p_view: "active",
    });
    expect(live.error).toBeNull();
    expect((live.data as Snapshot).answeredCount).toBe(1);
    expect((live.data as Snapshot).questions).toHaveLength(2); // one page plus lookahead
    expect((live.data as Snapshot).questions.map(row => row.id)).not.toContain(made.answered);

    // The limit-1 read ends before the answered row's rank, so it cannot prove
    // that the active view excludes answered questions.
    const allActive = await SERVER.rpc("public_room_snapshot", {
      p_code: made.room.code,
      p_token_hash: made.ownHash,
      p_sort: "top",
      p_limit: 50,
      p_view: "active",
    });
    expect(allActive.error).toBeNull();
    expect((allActive.data as Snapshot).questions.map(row => row.id)).toEqual([made.ownPending, made.approved]);

    const readAnswered = () => SERVER.rpc("public_room_snapshot", {
      p_code: made.room.code,
      p_token_hash: made.ownHash,
      p_sort: "top",
      p_limit: 50,
      p_view: "answered",
    });
    const first = await readAnswered();
    const retry = await readAnswered();
    expect(first.error).toBeNull();
    expect(retry.error).toBeNull();
    expect(retry.data).toEqual(first.data);
    expect((first.data as Snapshot).questions).toEqual([
      expect.objectContaining({
        id: made.answered,
        status: "answered",
        answer_body: "The host's comment.",
      }),
    ]);

    const legacy = await SERVER.rpc("public_room_snapshot", {
      p_code: made.room.code,
      p_token_hash: made.ownHash,
      p_sort: "top",
      p_limit: 50,
    });
    expect(legacy.error).toBeNull();
    expect(legacy.data).not.toHaveProperty("answeredCount");
    expect((legacy.data as Snapshot).questions.map(row => row.id)).toEqual(
      expect.arrayContaining([made.approved, made.ownPending, made.answered]),
    );
  });
});
