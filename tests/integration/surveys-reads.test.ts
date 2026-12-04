import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { NotAllowed, requireWorkspaceAccess, type Caller, type WorkspaceRef } from "@/lib/authz";
import { REASON_TO_SKIP, SERVER, dropWorkspaces, fakeHash, makeParticipant, makeRoom, makeWorkspace, publicClient, publicKeyPreflight } from "./support/project";
import { accepted, answer, createArgs, makeSurvey, manage, refused, SURVEYS, type PublicSurvey, type Results, type Survey, type SurveySnapshot } from "./support/surveys";

// SQL privacy and aggregates are real; identity is mocked at the existing authz
// seam. Browser rendering/CSV and new routes belong to later 011 stages. These
// tests therefore prove plain-text storage and SQL serialization, not HTML DOM.
describe.skipIf(REASON_TO_SKIP)("survey reads, privacy and tenant boundaries", () => {
  const owned: string[] = [];
  async function room() {
    const workspace = await makeWorkspace(); owned.push(workspace.id);
    return { ...await makeRoom(workspace.id), workspace };
  }
  afterAll(() => dropWorkspaces(owned));
  async function snapshot(code: string, hash?: string) {
    return accepted<SurveySnapshot>(await SURVEYS.rpc("public_room_snapshot", { p_code: code, ...(hash ? { p_token_hash: hash } : {}) }), "public snapshot");
  }

  it.each(["update_survey", "set_survey_results_public", "launch_survey", "close_survey", "delete_survey", "survey_results"])("%s returns the same HTTP 404 for a foreign survey and a missing survey", async name => {
    const a = await room(), b = await room(), foreign = await makeSurvey(b.id);
    const extra = name === "update_survey"
      ? { p_question: "Forged write", p_mode: "single", p_results_public: true, p_options: ["Bad A", "Bad B"] }
      : name === "set_survey_results_public" ? { p_public: true } : {};
    const forged = await manage(name, foreign, { p_room_id: a.id, ...extra });
    const missing = await manage(name, { id: randomUUID(), room_id: a.id }, extra);
    refused(forged, "PT404", "survey_not_found"); refused(missing, "PT404", "survey_not_found");
    expect(forged.error?.message, "tenant ownership is not disclosed in errors").toBe(missing.error?.message);
    const preserved = accepted<Survey>(await SURVEYS.from("surveys").select("*").eq("id", foreign.id).single(), "foreign survey preserved");
    expect(preserved.question).toBe(foreign.question); expect(preserved.status).toBe("draft"); expect(preserved.results_public).toBe(false);
  });

  it("missing parent ids and missing answers return HTTP 404 with the named error, not a missing-RPC fallback", async () => {
    refused(await SURVEYS.rpc("create_survey", createArgs(randomUUID())), "PT404", "room_not_found");
    refused(await SURVEYS.rpc("room_report", { p_room_id: randomUUID() }), "PT404", "room_not_found");
    refused(await answer(randomUUID(), randomUUID(), [randomUUID()]), "PT404", "survey_not_found");
    const r = await room(), s = await makeSurvey(r.id);
    accepted(await manage("launch_survey", s), "launch missing-participant fixture");
    refused(await answer(s.id, randomUUID(), [s.options[0].id]), "PT404", "question_not_in_room");
  });

  it("room-only report and creation entry points remain behind workspace authorization", async () => {
    const a = await room(), b = await room();
    const callerA: Caller = { userId: "user_test_report_a", orgId: a.workspace.clerkOrgId, orgRole: "org:admin" };
    const owner = accepted<WorkspaceRef>(await SERVER.from("workspaces").select("id,kind,clerk_org_id").eq("id", b.workspace.id).single(), "resolve report owner");
    for (const permission of ["room:read", "room:manage"] as const) {
      let refusal: unknown;
      try { requireWorkspaceAccess(owner, callerA, permission); } catch (error) { refusal = error; }
      expect(refusal, "a caller's active organization does not authorize a foreign room").toBeInstanceOf(NotAllowed);
    }
    const local = await makeSurvey(a.id, { p_question: "Local" }), foreign = await makeSurvey(b.id, { p_question: "FOREIGN-REPORT-CANARY" });
    const report = accepted<{ surveys: { id: string }[] }>(await SURVEYS.rpc("room_report", { p_room_id: a.id }), "room-scoped report");
    expect(report.surveys.map(s => s.id)).toEqual([local.id]);
    expect(JSON.stringify(report)).not.toContain(foreign.question);
  });

  it("private live totals stay hidden and revealed live totals require this visitor's answer until closing", async () => {
    const r = await room(), hash = fakeHash(), otherHash = fakeHash(), unansweredHash = fakeHash();
    const actor = await makeParticipant(r.id, hash), other = await makeParticipant(r.id, otherHash);
    const unanswered = await makeParticipant(r.id, unansweredHash);
    const s = await makeSurvey(r.id, { p_mode: "multiple", p_options: ["A", "B", "C"] });
    accepted(await manage("launch_survey", s), "launch private fixture");
    accepted(await answer(s.id, actor, [s.options[0].id, s.options[2].id]), "own multiple answer");
    accepted(await answer(s.id, other, [s.options[1].id]), "other answer");
    const own = (await snapshot(r.code, hash)).survey!;
    expect(Object.keys(own).sort(), "public survey SQL is an allowlist").toEqual(["id", "kind", "mine", "mode", "options", "question", "resultsPublic", "status"].sort());
    expect(own.mine.sort()).toEqual([s.options[0].id, s.options[2].id].sort());
    for (const o of own.options) expect(Object.keys(o).sort(), "private options never carry even a zero count").toEqual(["id", "label", "position"]);
    expect((await snapshot(r.code, otherHash)).survey!.mine).toEqual([s.options[1].id]);
    const anonymous = (await snapshot(r.code)).survey!;
    expect(anonymous.mine, "projector does not impersonate any participant").toEqual([]);
    expect(anonymous).not.toHaveProperty("respondents");
    expect((await snapshot(r.code, fakeHash())).survey!.mine, "unknown cookie cannot recover another token's choices").toEqual([]);
    const internal = accepted<Results>(await manage("survey_results", s), "members always receive aggregate counts");
    expect(internal.respondents).toBe(2); expect(internal.options.map(o => o.count)).toEqual([1, 1, 1]);
    accepted(await manage("set_survey_results_public", s, { p_public: true }), "presenter reveals results");
    for (const token of [undefined, unansweredHash, fakeHash()]) {
      const withheld = (await snapshot(r.code, token)).survey!;
      expect(withheld).toMatchObject({ id: s.id, status: "live", resultsPublic: true, mine: [] });
      expect(Object.keys(withheld).sort()).toEqual(["id", "kind", "mine", "mode", "options", "question", "resultsPublic", "status"].sort());
      for (const option of withheld.options) expect(Object.keys(option).sort()).toEqual(["id", "label", "position"]);
    }
    for (const token of [hash, otherHash]) {
      const visible = (await snapshot(r.code, token)).survey!;
      expect(visible.respondents, "only respondents see revealed live results").toBe(2);
      expect(visible.options.map(o => o.count)).toEqual([1, 1, 1]);
    }
    accepted(await answer(s.id, unanswered, [s.options[0].id]), "answer unlocks revealed live totals");
    const afterAnswer = (await snapshot(r.code, unansweredHash)).survey!;
    expect(afterAnswer.mine).toEqual([s.options[0].id]);
    expect(afterAnswer.respondents).toBe(3);
    expect(afterAnswer.options.map(o => o.count)).toEqual([2, 1, 1]);
    accepted(await manage("set_survey_results_public", s, { p_public: false }), "hide results again");
    const hidden = (await snapshot(r.code, hash)).survey!;
    expect(hidden).not.toHaveProperty("respondents"); expect(hidden.options.every(o => !("count" in o))).toBe(true);
    expect(JSON.stringify(hidden), "no internal parent ids or identity columns").not.toContain(r.id);
    expect(JSON.stringify(hidden)).not.toContain(actor); expect(JSON.stringify(hidden)).not.toContain(hash);
    accepted(await manage("set_survey_results_public", s, { p_public: true }), "reveal before closing");
    accepted(await manage("close_survey", s), "close revealed survey");
    for (const token of [undefined, fakeHash(), hash]) {
      const closed = (await snapshot(r.code, token)).survey!;
      expect(closed).toMatchObject({ status: "closed", resultsPublic: true, respondents: 3 });
      expect(closed.options.map(o => o.count)).toEqual([2, 1, 1]);
    }
  });

  it("keeps two live surveys stable, answerable, countable and disclosed independently", async () => {
    const r = await room(), hash = fakeHash(), actor = await makeParticipant(r.id, hash);
    const first = await makeSurvey(r.id, { p_question: "First live", p_results_public: true });
    const second = await makeSurvey(r.id, { p_question: "Second live", p_results_public: false });
    accepted(await manage("launch_survey", first), "launch first live survey");
    accepted(await manage("launch_survey", second), "launch second live survey");

    const before = await snapshot(r.code, hash);
    expect(before.surveys.map(survey => survey.id), "launch order is stable and a later launch appends").toEqual([first.id, second.id]);
    expect(before.survey?.id, "legacy singular selection is preserved during rollout")
      .toBe([first.id, second.id].sort().at(-1));

    accepted(await answer(first.id, actor, [first.options[0].id]), "answer first live survey");
    const afterFirst = await snapshot(r.code, hash);
    expect(afterFirst.surveys.map(survey => survey.id), "answering cannot reorder live cards").toEqual([first.id, second.id]);
    expect(afterFirst.surveys.find(survey => survey.id === first.id)).toMatchObject({
      mine: [first.options[0].id], respondents: 1,
    });
    const untouched = afterFirst.surveys.find(survey => survey.id === second.id)!;
    expect(untouched.mine, "answering one survey does not mark its sibling answered").toEqual([]);
    expect(untouched, "private per-survey disclosure remains private").not.toHaveProperty("respondents");
    expect(untouched.options.every(option => !("count" in option))).toBe(true);

    accepted(await answer(second.id, actor, [second.options[1].id]), "same participant answers second live survey");
    const firstResults = accepted<Results>(await manage("survey_results", first), "first independent count");
    const secondResults = accepted<Results>(await manage("survey_results", second), "second independent count");
    expect(firstResults.options.map(option => option.count)).toEqual([1, 0]);
    expect(secondResults.options.map(option => option.count)).toEqual([0, 1]);
    const privateSecond = (await snapshot(r.code, hash)).surveys.find(survey => survey.id === second.id)!;
    expect(privateSecond.mine).toEqual([second.options[1].id]);
    expect(privateSecond).not.toHaveProperty("respondents");

    accepted(await manage("set_survey_results_public", second, { p_public: true }), "reveal only second survey");
    const revealed = await snapshot(r.code, hash);
    expect(revealed.surveys.map(survey => survey.id), "disclosure changes cannot reorder cards").toEqual([first.id, second.id]);
    expect(revealed.surveys.find(survey => survey.id === first.id)?.options.map(option => option.count)).toEqual([1, 0]);
    expect(revealed.surveys.find(survey => survey.id === second.id)?.options.map(option => option.count)).toEqual([0, 1]);
  });

  it("answering in another room never unlocks revealed live results here, even after joining with the same token", async () => {
    const a = await room(), b = await room(), hash = fakeHash();
    const actorA = await makeParticipant(a.id, hash), actorB = await makeParticipant(b.id);
    const surveyA = await makeSurvey(a.id, { p_results_public: true });
    accepted(await manage("launch_survey", surveyA), "launch foreign answered survey");
    accepted(await answer(surveyA.id, actorA, [surveyA.options[0].id]), "answer in original room");
    expect((await snapshot(a.code, hash)).survey?.respondents).toBe(1);
    const s = await makeSurvey(b.id, { p_results_public: true }); accepted(await manage("launch_survey", s), "launch fixture");
    accepted(await answer(s.id, actorB, [s.options[0].id]), "answer fixture");
    const foreignToken = (await snapshot(b.code, hash)).survey!;
    expect(foreignToken.mine, "foreign token cannot select a participant from another room").toEqual([]);
    expect(foreignToken).not.toHaveProperty("respondents");
    expect(foreignToken.options.every(o => !("count" in o))).toBe(true);
    expect(JSON.stringify(foreignToken)).not.toContain(actorA);
    const joined = await makeParticipant(b.id, hash);
    const joinedSnapshot = (await snapshot(b.code, hash)).survey!;
    expect(joinedSnapshot.mine).toEqual([]);
    expect(joinedSnapshot).not.toHaveProperty("respondents");
    expect(joinedSnapshot.options.every(o => !("count" in o))).toBe(true);
    accepted(await answer(s.id, joined, [s.options[1].id]), "answer in this room");
    const answeredHere = (await snapshot(b.code, hash)).survey!;
    expect(answeredHere.mine).toEqual([s.options[1].id]); expect(answeredHere.respondents).toBe(2);
  });

  it("drafts are private, live outranks closed, and only the latest closed survey can remain visible", async () => {
    const r = await room(), old = await makeSurvey(r.id, { p_results_public: true });
    expect((await snapshot(r.code)).survey, "draft is never public even with results_public=true").toBeNull();
    accepted(await manage("launch_survey", old), "launch old");
    const firstLive = (await snapshot(r.code)).survey!;
    expect(firstLive).not.toHaveProperty("respondents");
    expect(firstLive.options.every(o => !("count" in o)), "even zero live counts are withheld").toBe(true);
    accepted(await manage("close_survey", old), "close old");
    expect((await snapshot(r.code)).survey).toMatchObject({ id: old.id, respondents: 0, mine: [] });
    const latest = await makeSurvey(r.id);
    accepted(await manage("launch_survey", latest), "launch private latest");
    expect((await snapshot(r.code)).survey!.id, "live private takes precedence over older public close").toBe(latest.id);
    accepted(await manage("close_survey", latest), "close private latest");
    expect((await snapshot(r.code)).survey, "private latest close must not resurrect older public survey").toBeNull();
    accepted(await manage("set_survey_results_public", latest, { p_public: true }), "reveal latest");
    accepted(await SERVER.rpc("close_room", { p_room_id: r.id, p_recipient_hash: fakeHash() }), "close room");
    const closed = (await snapshot(r.code)).survey!;
    expect(closed.id).toBe(latest.id); expect(closed.status).toBe("closed"); expect(closed.respondents).toBe(0);
  });

  it("banned tokens receive no survey state or private choice even when results are public", async () => {
    const r = await room(), hash = fakeHash(), actor = await makeParticipant(r.id, hash);
    const s = await makeSurvey(r.id, { p_results_public: true }); accepted(await manage("launch_survey", s), "launch fixture");
    accepted(await answer(s.id, actor, [s.options[0].id]), "answer before ban");
    accepted(await SERVER.rpc("ban_participant", { p_room_id: r.id, p_participant_id: actor, p_banned_by: "user_test_survey" }), "ban fixture");
    const banned = await snapshot(r.code, hash);
    expect(banned.banned).toBe(true); expect(banned.survey).toBeNull();
    const anonymous = (await snapshot(r.code)).survey!;
    expect(anonymous.id, "anonymous public view remains readable").toBe(s.id);
    expect(anonymous).not.toHaveProperty("respondents");
    expect(anonymous.options.every(o => !("count" in o))).toBe(true);
    accepted(await manage("close_survey", s), "close revealed survey after ban");
    expect((await snapshot(r.code)).survey!.respondents, "closed totals remain public").toBe(1);
    expect((await snapshot(r.code, hash)).survey, "banned visitor still receives no survey").toBeNull();
  });

  it("prepared snapshots contain no survey even when a direct fixture bypasses the lifecycle RPC", async () => {
    const r = await room();
    const prepared = accepted<{ id: string; code: string }>(await SURVEYS.rpc("prepare_room", {
      p_workspace_id: r.workspace.id, p_code: `T${randomUUID().replaceAll("-", "").slice(0, 5).toUpperCase()}`,
      p_name: "Prepared privacy", p_moderated: true, p_starts_at: null, p_request_id: randomUUID(), p_prepared_limit: 20,
    }), "prepared fixture");
    const s = await makeSurvey(prepared.id, { p_results_public: true });
    accepted(await SURVEYS.from("surveys").update({ status: "live", launched_at: new Date().toISOString() }).eq("id", s.id), "deliberately bypass lifecycle RPC in fixture");
    const preparedSnapshot = await snapshot(prepared.code);
    expect(preparedSnapshot.room.status).toBe("prepared");
    expect(preparedSnapshot.survey, "prepared public branch is an unconditional privacy boundary").toBeNull();
  });

  it("survey question and label payloads remain plain text through snapshot, results and report", async () => {
    const r = await room(), question = '<script>alert("survey")</script>', label = '<img src=x onerror=alert(1)>';
    const s = await makeSurvey(r.id, { p_question: question, p_options: [label, "=SUM(A1:A2)"], p_results_public: true });
    accepted(await manage("launch_survey", s), "launch text fixture");
    const publicSurvey = (await snapshot(r.code)).survey!;
    expect(publicSurvey.question, "SQL does not interpret markup as executable content").toBe(question);
    expect(publicSurvey.options.map(o => o.label)).toEqual([label, "=SUM(A1:A2)"]);
    const results = accepted<Results>(await manage("survey_results", s), "results text");
    expect(results.options[0].label).toBe(label);
    const report = accepted<{ surveys: PublicSurvey[] }>(await SURVEYS.rpc("room_report", { p_room_id: r.id }), "report text");
    expect(report.surveys[0].question).toBe(question); expect(report.surveys[0].options[0].label).toBe(label);
  });

  it("report uses admitted identities and distinct union math, including hidden askers/current voters", async () => {
    const r = await room(); const actors = await Promise.all(Array.from({ length: 6 }, () => makeParticipant(r.id)));
    const [a, b, c, d, e] = actors;
    const questions = accepted<{ id: string; status: string }[]>(await SERVER.from("questions").insert([
      { room_id: r.id, participant_id: a, body: "Approved", status: "approved", vote_count: 2 },
      { room_id: r.id, participant_id: a, body: "Waiting", status: "pending", vote_count: 1 },
      { room_id: r.id, participant_id: b, body: "Hidden", status: "hidden", vote_count: 7 },
      { room_id: r.id, participant_id: null, body: "Anonymous legacy", status: "answered", vote_count: 3 },
    ]).select("id,status"), "report question fixtures");
    const approved = questions.find(q => q.status === "approved")!.id, hidden = questions.find(q => q.status === "hidden")!.id;
    const answered = questions.find(q => q.status === "answered")!.id;
    accepted(await SERVER.from("votes").insert([
      { question_id: approved, participant_id: a }, { question_id: approved, participant_id: c },
      { question_id: hidden, participant_id: b }, { question_id: answered, participant_id: d },
    ]), "current-voter fixtures");
    const s = await makeSurvey(r.id, { p_mode: "multiple" }); accepted(await manage("launch_survey", s), "launch report fixture");
    for (const actor of [a, d, e]) accepted(await answer(s.id, actor, s.options.map(o => o.id)), "respondent fixtures");
    accepted(await SERVER.rpc("close_room", { p_room_id: r.id, p_recipient_hash: fakeHash() }), "report close");
    type Report = { participants: number; engaged: number; engagedPercent: number | null; askers: number; votingNow: number; upvotes: number; questions: Record<string, number>; surveys: Results[] };
    const report = accepted<Report>(await SURVEYS.rpc("room_report", { p_room_id: r.id }), "report aggregates");
    expect(report.participants, "six admitted identities includes an inactive identity").toBe(6);
    expect(report.askers, "distinct non-null askers, including hidden questions").toBe(2);
    expect(report.votingNow, "current voters include a hidden question's existing vote").toBe(4);
    expect(report.engaged, "askers union voters union respondents must deduplicate overlap").toBe(5);
    expect(report.engagedPercent).toBeCloseTo(100 * 5 / 6);
    expect(report.questions).toEqual({ approved: 1, answered: 1, waiting: 1, hidden: 1 });
    expect(report.upvotes, "only upvote sum excludes hidden questions").toBe(6);
    expect(report.surveys[0].respondents).toBe(3); expect(report.surveys[0].options.map(o => o.count)).toEqual([3, 3]);
    accepted(await SERVER.from("votes").delete().eq("question_id", approved).eq("participant_id", c), "withdraw current voter");
    accepted(await SERVER.rpc("set_question_status", { p_room_id: r.id, p_question_id: approved, p_from: ["approved"], p_to: "hidden" }), "post-close moderation");
    const changed = accepted<Report>(await SURVEYS.rpc("room_report", { p_room_id: r.id }), "report remains live after close");
    expect(changed.votingNow).toBe(3); expect(changed.engaged).toBe(4); expect(changed.upvotes).toBe(4);
    expect(changed.questions.hidden).toBe(2);
    const empty = await room();
    const zero = accepted<Report>(await SURVEYS.rpc("room_report", { p_room_id: empty.id }), "empty report");
    expect(zero.participants).toBe(0); expect(zero.engaged).toBe(0); expect(zero.engagedPercent).toBeNull(); expect(zero.surveys).toEqual([]);
  });
});

describe.skipIf(REASON_TO_SKIP)("survey service-only grants and public denial", () => {
  const owned: string[] = [];
  beforeEach(async context => {
    if (!await publicKeyPreflight()) return context.skip();
  });
  afterAll(() => dropWorkspaces(owned));
  it("proves each table contains service-readable rows, then refuses public reads and writes", async () => {
    const w = await makeWorkspace(); owned.push(w.id); const r = await makeRoom(w.id), actor = await makeParticipant(r.id);
    const s = await makeSurvey(r.id); accepted(await manage("launch_survey", s), "service launch");
    accepted(await answer(s.id, actor, [s.options[0].id]), "service answer");
    const anon = publicClient() as unknown as SupabaseClient;
    for (const [table, field, id] of [["surveys", "id", s.id], ["survey_options", "survey_id", s.id], ["survey_answers", "survey_id", s.id]]) {
      const visible = accepted<unknown[]>(await SURVEYS.from(table).select("*").eq(field, id), `${table} exists and service can read`);
      expect(visible.length, `${table} denial must be tested against actual rows`).toBeGreaterThan(0);
      const denied = await anon.from(table).select("*").eq(field, id);
      expect(denied.error?.code, `${table} public SELECT privilege`).toBe("42501"); expect(denied.data).toBeNull();
    }
    const inserts: readonly [string, Record<string, unknown>][] = [
      ["surveys", { room_id: r.id, question: "Public injection", mode: "single", position: 99 }],
      ["survey_options", { survey_id: s.id, position: 3, label: "Public injection" }],
      ["survey_answers", { survey_id: s.id, participant_id: actor, option_id: s.options[1].id, room_id: r.id, mode: "single" }],
    ];
    for (const [table, payload] of inserts) expect((await anon.from(table).insert(payload)).error?.code, `${table} public INSERT privilege`).toBe("42501");
    const rpcArgs = [
      ["create_survey", createArgs(r.id)],
      ["update_survey", { p_survey_id: s.id, p_room_id: r.id, p_question: "Changed", p_mode: "single", p_results_public: false, p_options: ["A", "B"] }],
      ["set_survey_results_public", { p_survey_id: s.id, p_room_id: r.id, p_public: true }],
      ...["launch_survey", "close_survey", "delete_survey", "survey_results"].map(name => [name, { p_survey_id: s.id, p_room_id: r.id }] as const),
      ["answer_survey", { p_survey_id: s.id, p_participant_id: actor, p_option_ids: [s.options[0].id] }],
      ["room_report", { p_room_id: r.id }],
      ["close_room", { p_room_id: r.id, p_recipient_hash: fakeHash() }],
      ["public_room_snapshot", { p_code: r.code }],
    ] as const;
    // check_survey_option_count returns trigger and is not a PostgREST RPC;
    // schema-catalog.test.ts checks its revoked ACL alongside every 011 function.
    for (const [name, args] of rpcArgs) {
      const denied = await anon.rpc(name, args);
      expect(denied.error?.code, `${name} must exist and be service-only`).toBe("42501");
      expect(denied.data, `${name} public execution must return no data`).toBeNull();
    }
  });
});
