import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { REASON_TO_SKIP, SERVER, dropWorkspaces, fakeHash, makeParticipant, makeRoom, makeWorkspace } from "./support/project";
import { accepted, answer, createArgs, makeSurvey, manage, optionsOf, refused, SURVEYS, type Survey } from "./support/surveys";

// Real hosted development transactions and locks; fake Clerk IDs. No migration
// is applied by this suite. Every test owns its workspace and cascade cleanup.
describe.skipIf(REASON_TO_SKIP)("survey transactions and lifecycle", () => {
  const owned: string[] = [];
  async function room() {
    const workspace = await makeWorkspace(); owned.push(workspace.id);
    return { ...await makeRoom(workspace.id), workspaceId: workspace.id };
  }
  afterAll(() => dropWorkspaces(owned));

  it("creates ordered trimmed options, replaces draft options, and replays creation after edits and lifecycle changes", async () => {
    const r = await room(); const args = createArgs(r.id, { p_question: "  Pick one  ", p_options: ["  Left ", " Right  "] });
    const first = accepted<Survey>(await SURVEYS.rpc("create_survey", args), "first create");
    expect(first.question).toBe("Pick one"); expect(first.position).toBe(1);
    const originalOptions = await optionsOf(first.id);
    expect(originalOptions.map(o => [o.label, o.position])).toEqual([["Left", 1], ["Right", 2]]);
    const edited = accepted<Survey>(await manage("update_survey", first, {
      p_question: "Changed", p_mode: "multiple", p_results_public: true, p_options: ["New A", "New B", "New C"],
    }), "draft edits replace options atomically");
    expect((await optionsOf(first.id)).every(o => !originalOptions.some(old => old.id === o.id))).toBe(true);
    for (const transition of [null, "launch_survey", "close_survey"] as const) {
      if (transition) accepted(await manage(transition, first), transition);
      const retry = accepted<Survey>(await SURVEYS.rpc("create_survey", args), "A11 replay compares no editable fields or lifecycle state");
      expect(retry.id).toBe(first.id); expect(retry.question).toBe(edited.question); expect(retry.mode).toBe("multiple");
    }
    const second = await makeSurvey(r.id); expect(second.position).toBe(2);
  });

  it("the fiftieth survey is the only winner of two concurrent creates, and a replay still succeeds at quota", async () => {
    const r = await room();
    const seeded = await Promise.all(Array.from({ length: 49 }, () => SURVEYS.rpc("create_survey", createArgs(r.id))));
    seeded.forEach(result => accepted(result, "seed 49 surveys below quota"));
    const races = await Promise.all([SURVEYS.rpc("create_survey", createArgs(r.id)), SURVEYS.rpc("create_survey", createArgs(r.id))]);
    expect(races.filter(x => !x.error), "room lock must permit only survey 50").toHaveLength(1);
    const loser = races.find(x => x.error)!; refused(loser, "P0005", "survey_limit_reached");
    const rows = accepted<Survey[]>(await SURVEYS.from("surveys").select("*").eq("room_id", r.id), "quota count");
    expect(rows, "count-and-insert must be one transaction").toHaveLength(50);
    expect(new Set(rows.map(s => s.position)).size, "positions allocated under the same room lock").toBe(50);
    const first = seeded[0].data as Survey;
    const retry = accepted<Survey>(await SURVEYS.rpc("create_survey", createArgs(r.id, {
      p_request_id: first.request_id, p_question: "Ignored after editing", p_options: [],
    })), "A11 replay precedes quota and payload validation");
    expect(retry.id).toBe(first.id);
  });

  it("concurrent identical create requests create one resource and one option set", async () => {
    const r = await room(), args = createArgs(r.id);
    const replies = await Promise.all(Array.from({ length: 4 }, () => SURVEYS.rpc("create_survey", args)));
    replies.forEach(reply => accepted(reply, "same request retry"));
    expect(new Set(replies.map(reply => reply.data.id)).size, "request uniqueness").toBe(1);
    expect(await optionsOf(replies[0].data.id), "retry cannot duplicate options").toHaveLength(2);
  });

  it.each([
    null, [], ["One"], Array.from({ length: 9 }, (_, i) => String(i)), ["Same", " Same "],
    ["", "Valid"], ["   ", "Valid"], ["x".repeat(81), "Valid"], [null, "Valid"],
  ].map(options => [options] as const))("rejects invalid option payload %j without changing a draft", async options => {
    const r = await room(), s = await makeSurvey(r.id);
    refused(await SURVEYS.rpc("create_survey", createArgs(r.id, { p_options: options })), "P0001", "invalid_survey_options");
    refused(await manage("update_survey", s, {
      p_question: "Must roll back", p_mode: "multiple", p_results_public: true, p_options: options,
    }), "P0001", "invalid_survey_options");
    expect(await optionsOf(s.id), "invalid update preserves original option ids and values").toEqual(s.options);
    const unchanged = accepted<Survey>(await SURVEYS.from("surveys").select("*").eq("id", s.id).single(), "read preserved draft");
    expect(unchanged.question).toBe(s.question);
  });

  it("two simultaneous launches both succeed and keep independent lifecycle receipts", async () => {
    const r = await room(), a = await makeSurvey(r.id), b = await makeSurvey(r.id);
    const replies = await Promise.all([manage("launch_survey", a), manage("launch_survey", b)]);
    replies.forEach(reply => accepted<Survey>(reply, "both live surveys launch"));
    const live = accepted<Survey[]>(await SURVEYS.from("surveys").select("*").eq("room_id", r.id).eq("status", "live"), "both live rows");
    expect(live.map(survey => survey.id).sort()).toEqual([a.id, b.id].sort());
    for (const survey of live) {
      const retry = accepted<Survey>(await manage("launch_survey", survey), "launch replay");
      expect(retry.launched_at, "launch replay preserves each launch time").toBe(survey.launched_at);
    }
    const closed = accepted<Survey>(await manage("close_survey", a), "close one live survey");
    expect(accepted<Survey>(await manage("close_survey", a), "close replay").closed_at).toBe(closed.closed_at);
    expect(accepted<Survey>(await SURVEYS.from("surveys").select("*").eq("id", b.id).single(), "other remains live").status).toBe("live");
    refused(await manage("launch_survey", a), "P0001", "survey_not_draft");
    const draft = await makeSurvey(r.id);
    refused(await manage("close_survey", draft), "P0001", "survey_not_live");
    accepted(await manage("launch_survey", draft), "another draft launches while a sibling is live");
  });

  it("draft creation works in prepared and closed rooms, but launch requires an open room", async () => {
    const r = await room();
    const prepared = accepted<{ id: string }>(await SURVEYS.rpc("prepare_room", {
      p_workspace_id: r.workspaceId, p_code: `T${randomUUID().replaceAll("-", "").slice(0, 5).toUpperCase()}`,
      p_name: "Prepared survey room", p_moderated: true, p_starts_at: null, p_request_id: randomUUID(), p_prepared_limit: 20,
    }), "prepared fixture");
    const draft = await makeSurvey(prepared.id);
    refused(await manage("launch_survey", draft), "P0002", "room_not_open");
    accepted(await SURVEYS.rpc("delete_prepared_room", { p_room_id: prepared.id }), "prepared delete cascades draft surveys");
    expect(await optionsOf(draft.id)).toEqual([]);
    expect(accepted<Survey[]>(await SURVEYS.from("surveys").select("*").eq("id", draft.id), "deleted draft")).toEqual([]);
    accepted(await SERVER.rpc("close_room", { p_room_id: r.id, p_recipient_hash: fakeHash() }), "close fixture");
    const closedDraft = await makeSurvey(r.id);
    refused(await manage("launch_survey", closedDraft), "P0002", "room_not_open");
  });

  it("launch freezes question/options against concurrent edits and draft deletion", async () => {
    const r = await room(), s = await makeSurvey(r.id);
    const changes = { p_question: "Edited before launch", p_mode: "multiple", p_results_public: true, p_options: ["Changed A", "Changed B"] };
    const [edit, launch] = await Promise.all([manage("update_survey", s, changes), manage("launch_survey", s)]);
    accepted(launch, "launch wins eventually");
    if (edit.error) refused(edit, "P0001", "survey_not_draft");
    const live = accepted<Survey>(await SURVEYS.from("surveys").select("*").eq("id", s.id).single(), "read live survey");
    expect(live.status).toBe("live");
    expect(live.question, "edit either commits wholly before launch or is refused").toBe(edit.error ? s.question : changes.p_question);
    const frozen = await optionsOf(s.id);
    refused(await manage("update_survey", s, { ...changes, p_question: "After launch" }), "P0001", "survey_not_draft");
    refused(await manage("delete_survey", s), "P0001", "survey_not_draft");
    expect(await optionsOf(s.id), "rejected lifecycle edits preserve option identities").toEqual(frozen);
    accepted(await manage("close_survey", s), "close fixture");
    refused(await manage("update_survey", s, changes), "P0001", "survey_not_draft");
    refused(await manage("delete_survey", s), "P0001", "survey_not_draft");
  });

  it("reveal is a desired boolean state in draft, live and closed surveys", async () => {
    const r = await room(), s = await makeSurvey(r.id);
    for (const transition of [null, "launch_survey", "close_survey"] as const) {
      if (transition) accepted(await manage(transition, s), transition);
      for (const value of [true, true, false, false]) {
        expect(accepted<Survey>(await manage("set_survey_results_public", s, { p_public: value }), "idempotent reveal").results_public).toBe(value);
      }
    }
  });

  it("answers enforce arity, option ownership, immutable selections and identical retry", async () => {
    const r = await room(), s = await makeSurvey(r.id), foreign = await makeSurvey(r.id);
    const actor = await makeParticipant(r.id);
    refused(await answer(s.id, actor, [s.options[0].id]), "P0001", "survey_not_live");
    accepted(await manage("launch_survey", s), "launch fixture");
    for (const values of [null, [], [null], [s.options[0].id, s.options[0].id], s.options.map(o => o.id)]) {
      refused(await answer(s.id, actor, values), "P0001", "invalid_survey_answer");
    }
    refused(await answer(s.id, actor, [foreign.options[0].id]), "PT404", "survey_option_not_found");
    refused(await answer(s.id, actor, [randomUUID()]), "PT404", "survey_option_not_found");
    const requests = await Promise.all(Array.from({ length: 4 }, () => answer(s.id, actor, [s.options[0].id])));
    requests.forEach(reply => accepted(reply, "identical concurrent answer replay"));
    refused(await answer(s.id, actor, [s.options[1].id]), "P0001", "already_answered");
    const answers = accepted<{ option_id: string }[]>(await SURVEYS.from("survey_answers").select("option_id").eq("survey_id", s.id), "answers persisted");
    expect(answers, "immutable selection is stored exactly once").toEqual([{ option_id: s.options[0].id }]);
    accepted(await manage("close_survey", s), "close fixture");
    refused(await answer(s.id, actor, [s.options[0].id]), "P0001", "survey_not_live");
  });

  it("multiple answers are sets: reordered retry succeeds and concurrent different sets lose", async () => {
    const r = await room(), s = await makeSurvey(r.id, { p_mode: "multiple", p_options: ["A", "B", "C"] });
    const actor = await makeParticipant(r.id), racer = await makeParticipant(r.id);
    accepted(await manage("launch_survey", s), "launch fixture");
    const ids = s.options.map(o => o.id);
    accepted(await answer(s.id, actor, [ids[0], ids[2]]), "multiple answer");
    accepted(await answer(s.id, actor, [ids[2], ids[0]]), "set order is irrelevant to replay");
    refused(await answer(s.id, actor, ids), "P0001", "already_answered");
    const replies = await Promise.all([answer(s.id, racer, [ids[0], ids[1]]), answer(s.id, racer, [ids[2]])]);
    expect(replies.filter(x => !x.error), "token lock serializes competing sets").toHaveLength(1);
    refused(replies.find(x => x.error)!, "P0001", "already_answered");
  });

  it("an admitted participant cannot answer another room's survey, including the same token in another room", async () => {
    const a = await room(), b = await room(), hash = fakeHash();
    const actorA = await makeParticipant(a.id, hash), actorB = await makeParticipant(b.id, hash);
    const s = await makeSurvey(b.id); accepted(await manage("launch_survey", s), "launch fixture");
    refused(await answer(s.id, actorA, [s.options[0].id]), "PT404", "question_not_in_room");
    accepted(await answer(s.id, actorB, [s.options[0].id]), "the room-local identity succeeds");
  });

  it("ban and answer share the token lock; later answers fail in that workspace only", async () => {
    const a = await room(), b = await room(), hash = fakeHash();
    const actorA = await makeParticipant(a.id, hash), actorB = await makeParticipant(b.id, hash);
    const sa = await makeSurvey(a.id), sb = await makeSurvey(b.id);
    accepted(await manage("launch_survey", sa), "launch A"); accepted(await manage("launch_survey", sb), "launch B");
    const [response, ban] = await Promise.all([
      answer(sa.id, actorA, [sa.options[0].id]),
      SERVER.rpc("ban_participant", { p_room_id: a.id, p_participant_id: actorA, p_banned_by: "user_test_survey" }),
    ]);
    accepted(ban, "ban commits"); if (response.error) refused(response, "P0004", "participant_banned");
    refused(await answer(sa.id, actorA, [sa.options[0].id]), "P0004", "participant_banned");
    accepted(await answer(sb.id, actorB, [sb.options[0].id]), "workspace-scoped ban leaves other workspace's identity intact");
  });

  it("close_survey serializes with answers and leaves no live survey", async () => {
    const r = await room(), s = await makeSurvey(r.id), actor = await makeParticipant(r.id);
    accepted(await manage("launch_survey", s), "launch fixture");
    const [response, closed] = await Promise.all([answer(s.id, actor, [s.options[0].id]), manage("close_survey", s)]);
    accepted(closed, "close commits"); if (response.error) refused(response, "P0001", "survey_not_live");
    refused(await answer(s.id, actor, [s.options[0].id]), "P0001", "survey_not_live");
    const count = accepted<{ option_id: string }[]>(await SURVEYS.from("survey_answers").select("option_id").eq("survey_id", s.id), "race answer count");
    expect(count).toHaveLength(response.error ? 0 : 1);
  });

  it("close_room closes all live surveys at the room's timestamp, preserves receipts, and reopening does not relaunch", async () => {
    const r = await room();
    const s = await makeSurvey(r.id, { p_results_public: true });
    const sibling = await makeSurvey(r.id, { p_results_public: true });
    const draft = await makeSurvey(r.id);
    const actorHash = fakeHash(), actor = await makeParticipant(r.id, actorHash);
    accepted(await manage("launch_survey", s), "launch fixture");
    accepted(await manage("launch_survey", sibling), "launch sibling fixture");
    const hash = fakeHash(), args = { p_room_id: r.id, p_recipient_hash: hash };
    const [response, closedResult] = await Promise.all([answer(s.id, actor, [s.options[0].id]), SERVER.rpc("close_room", args)]);
    const receipt = accepted<{ id: string; closed_at: string }>(closedResult, "atomic room close");
    if (response.error) refused(response, "P0002", "room_not_open");
    const snapshot = accepted<{ surveys: { id: string }[] }>(await SURVEYS.rpc("public_room_snapshot", {
      p_code: r.code,
      p_token_hash: actorHash,
    }), "closed survey batch snapshot");
    expect(snapshot.surveys.map(survey => survey.id)).toEqual([s.id, sibling.id]);
    const surveyClosed = accepted<Survey>(await SURVEYS.from("surveys").select("*").eq("id", s.id).single(), "closed survey");
    expect(surveyClosed.status).toBe("closed"); expect(surveyClosed.closed_at).toBe(receipt.closed_at);
    const siblingClosed = accepted<Survey>(await SURVEYS.from("surveys").select("*").eq("id", sibling.id).single(), "closed sibling survey");
    expect(siblingClosed.status).toBe("closed"); expect(siblingClosed.closed_at).toBe(receipt.closed_at);
    expect(accepted<Survey>(await SURVEYS.from("surveys").select("*").eq("id", draft.id).single(), "draft after close").status).toBe("draft");
    expect(accepted<{ id: string }>(await SERVER.rpc("close_room", args), "receipt retry").id).toBe(receipt.id);
    refused(await answer(s.id, actor, [s.options[0].id]), "P0002", "room_not_open");
    accepted(await SERVER.rpc("reopen_room", { p_room_id: r.id, p_open_limit: 10, p_participant_cap: 100 }), "reopen fixture");
    expect(accepted<Survey>(await SURVEYS.from("surveys").select("*").eq("id", s.id).single(), "survey after reopen").status).toBe("closed");
    expect(accepted<Survey>(await SURVEYS.from("surveys").select("*").eq("id", sibling.id).single(), "sibling after reopen").status).toBe("closed");
    refused(await answer(s.id, actor, [s.options[0].id]), "P0001", "survey_not_live");
  });

  it("simultaneous launch and room close never leave a live survey in a closed room", async () => {
    const r = await room(), s = await makeSurvey(r.id);
    const [launch, close] = await Promise.all([manage("launch_survey", s), SERVER.rpc("close_room", { p_room_id: r.id, p_recipient_hash: fakeHash() })]);
    accepted(close, "room closes"); if (launch.error) refused(launch, "P0002", "room_not_open");
    const final = accepted<Survey>(await SURVEYS.from("surveys").select("*").eq("id", s.id).single(), "post-race survey state");
    expect(final.status, "room share lock around launch must serialize with room close").toBe(launch.error ? "draft" : "closed");
  });

  it("deferred cardinality serializes direct writes without deadlocking compatible inserts", async () => {
    const r = await room(), s = await makeSurvey(r.id, { p_options: ["One", "Two", "Three", "Four", "Five", "Six", "Seven"] });
    const writes = await Promise.all([8, 9].map(position => SURVEYS.from("survey_options").insert({ survey_id: s.id, position, label: `Option ${position}` })));
    expect(writes.filter(x => !x.error), "7 plus two inserts admits only the eighth option").toHaveLength(1);
    refused(writes.find(x => x.error)!, "23514", "survey_options_count");
    expect(await optionsOf(s.id)).toHaveLength(8);
    const small = await makeSurvey(r.id);
    const legal = await Promise.all([3, 4].map(position => SURVEYS.from("survey_options").insert({ survey_id: small.id, position, label: `Option ${position}` })));
    legal.forEach(result => accepted(result, "NO KEY UPDATE count lock must not deadlock compatible FK inserts"));
    expect(await optionsOf(small.id)).toHaveLength(4);
    const three = await makeSurvey(r.id, { p_options: ["A", "B", "C"] });
    const deletes = await Promise.all(three.options.slice(0, 2).map(option => SURVEYS.from("survey_options").delete().eq("id", option.id)));
    expect(deletes.filter(x => !x.error), "3 minus two deletes admits only one deletion").toHaveLength(1);
    refused(deletes.find(x => x.error)!, "23514", "survey_options_count");
    expect(await optionsOf(three.id)).toHaveLength(2);
  });
});
