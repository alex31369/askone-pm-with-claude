import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { dropWorkspaces, fakeHash, makeParticipant, makeRoom, makeWorkspace, publicClient, publicKeyPreflight, REASON_TO_SKIP } from "./support/project";
import { accepted, makeSurvey, manage, refused, SURVEYS } from "./support/surveys";
import { toPublicSurvey } from "@/lib/surveys";

// Real applied development constraints, transactions and SQL/public DTOs.
// Identity is fake; no browser, migration application or production service.
describe.skipIf(REASON_TO_SKIP)("J1b immutable word-cloud responses", () => {
  const owned: string[] = [];
  let workspace: string, room: { id: string; code: string }, other: { id: string; code: string };
  beforeAll(async () => {
    const a = await makeWorkspace(), b = await makeWorkspace(); owned.push(a.id, b.id); workspace = a.id;
    room = await makeRoom(a.id); other = await makeRoom(b.id);
  });
  afterAll(() => dropWorkspaces(owned));
  const send = (surveyId: string, actor: string, text: string) => SURVEYS.rpc("answer_word_cloud", {
    p_survey_id: surveyId, p_participant_id: actor, p_text: text,
  });
  async function cloud(resultsPublic = true) {
    const s = await makeSurvey(room.id, { p_kind: "word_cloud", p_mode: null, p_options: [], p_results_public: resultsPublic });
    accepted(await manage("launch_survey", s), "launch cloud"); return s;
  }
  async function snapshot(token?: string) {
    return accepted<{ survey: unknown }>(await SURVEYS.rpc("public_room_snapshot", { p_code: room.code, p_token_hash: token }), "cloud snapshot");
  }
  it("normalizes once, accepts identical retries including concurrency, refuses edits and isolates rooms", async () => {
    const s = await cloud(), actor = await makeParticipant(room.id), outsider = await makeParticipant(other.id);
    const text = "  Clear\n\t\u0085\u00a0\u1680\u2003\u2028\u2029\u202f\u205f\u3000\ufeff thinking ";
    const attempts = await Promise.all([send(s.id, actor, text), send(s.id, actor, "Clear thinking")]);
    attempts.forEach(result => accepted(result, "same normalized response retry"));
    refused(await send(s.id, actor, "Different"), "P0001", "already_answered");
    refused(await send(s.id, outsider, "Forged"), "PT404", "question_not_in_room");
    refused(await manage("survey_results", s, { p_room_id: other.id }), "PT404", "survey_not_found");
    refused(await manage("hide_survey_text", s, { p_room_id: other.id, p_participant_id: actor }), "PT404", "survey_text_not_found");
    refused(await SURVEYS.from("survey_text_answers").update({ body: "Changed" }).eq("survey_id", s.id), "23514", "survey_text_immutable");
    const rows = accepted<{ body: string }[]>(await SURVEYS.from("survey_text_answers").select("body").eq("survey_id", s.id), "stored normalized text");
    expect(rows).toEqual([{ body: "Clear thinking" }]);
    accepted(await manage("close_survey", s), "close cloud");
    refused(await send(s.id, await makeParticipant(room.id), "Late"), "P0001", "survey_not_live");
  });
  it("database constraints enforce the primary key, room/kind ownership, normalized bounds and statuses", async () => {
    const s = await cloud(), actor = await makeParticipant(room.id), outsider = await makeParticipant(other.id);
    const choice = await makeSurvey(room.id);
    const row = { survey_id: s.id, participant_id: actor, room_id: room.id, body: "Clear" };
    for (const body of ["", "x".repeat(41), " leading", "two  spaces", "line\nbreak", "\u0085"])
      refused(await SURVEYS.from("survey_text_answers").insert({ ...row, body }), "23514", "survey_text_answers_body_check");
    refused(await SURVEYS.from("survey_text_answers").insert({ ...row, status: "pending" }), "23514", "survey_text_answers_status_check");
    refused(await SURVEYS.from("survey_text_answers").insert({ ...row, kind: "choice" }), "23514", "survey_text_answers_kind_check");
    refused(await SURVEYS.from("survey_text_answers").insert({ ...row, survey_id: choice.id }), "23503", "survey_text_answers_survey_room_kind_fkey");
    refused(await SURVEYS.from("survey_text_answers").insert({ ...row, participant_id: outsider }), "23503", "survey_text_answers_participant_room_fkey");
    accepted(await send(s.id, actor, "x".repeat(40)), "40 character boundary");
    refused(await SURVEYS.from("survey_text_answers").insert(row), "23505", "survey_text_answers_pkey");
    refused(await send(choice.id, actor, "Wrong kind"), "P0001", "invalid_survey_answer");
    accepted(await manage("close_survey", s), "close constraint fixture");
  });
  it("keeps a private live cloud answerable, withholds words, preserves the receipt and disappears only after closure", async () => {
    const s = await cloud(false), hash = fakeHash(), actor = await makeParticipant(room.id, hash);
    accepted(await send(s.id, actor, "Unanchored"), "private live response");
    for (const [token, answered] of [[undefined, false], [hash, true]] as const) {
      const raw = (await snapshot(token)).survey;
      expect(JSON.stringify(raw)).not.toContain("Unanchored");
      expect(raw).not.toHaveProperty("words");
      expect(raw).not.toHaveProperty("respondents");
      expect(toPublicSurvey(raw)).toMatchObject({ kind: "word_cloud", answered, disclosure: { state: "private" } });
    }
    accepted(await manage("set_survey_results_public", s, { p_public: true }), "reveal live cloud");
    for (const token of [undefined, hash]) expect(toPublicSurvey((await snapshot(token)).survey)).toMatchObject({
      disclosure: { state: "visible", aggregate: { respondents: 1, words: [{ word: "Unanchored", count: 1 }] } },
    });
    accepted(await manage("set_survey_results_public", s, { p_public: false }), "hide live aggregate again");
    expect(toPublicSurvey((await snapshot()).survey)).toMatchObject({ disclosure: { state: "private" } });
    expect(toPublicSurvey((await snapshot(hash)).survey)).toMatchObject({ answered: true, disclosure: { state: "private" } });
    accepted(await manage("close_survey", s), "close private cloud");
    expect((await snapshot()).survey).toBeNull();
    expect((await snapshot(hash)).survey).toBeNull();
  });
  it("reveals approved case-folded aggregates live to everybody, preserves first approved casing and never leaks hidden text", async () => {
    const s = await cloud(), hash = fakeHash(), first = await makeParticipant(room.id, hash), second = await makeParticipant(room.id), third = await makeParticipant(room.id);
    accepted(await send(s.id, first, "ClEar"), "first casing");
    accepted(await send(s.id, second, "clear"), "group case-insensitively");
    accepted(await send(s.id, third, "<script>alert(1)</script>"), "plain text response");
    for (const token of [undefined, hash]) expect(toPublicSurvey((await snapshot(token)).survey)).toMatchObject({
      kind: "word_cloud", disclosure: { state: "visible", aggregate: { respondents: 3, words: expect.arrayContaining([{ word: "ClEar", count: 2 }]) } },
    });
    accepted(await manage("hide_survey_text", s, { p_participant_id: first }), "one-tap hide");
    accepted(await manage("hide_survey_text", s, { p_participant_id: first }), "hide retry");
    accepted(await send(s.id, first, "ClEar"), "answer retry cannot resurrect hidden text");
    accepted(await manage("hide_survey_text", s, { p_participant_id: third }), "hide hostile text");
    const results = accepted(await manage("survey_results", s), "approved export aggregate");
    expect(results).toEqual({ kind: "word_cloud", options: [], respondents: 1, words: [{ word: "clear", count: 1 }] });
    for (const token of [undefined, hash]) {
      const raw = (await snapshot(token)).survey;
      expect(JSON.stringify(raw)).not.toMatch(/ClEar|script|participant|token|submissions/);
      expect(toPublicSurvey(raw)).toMatchObject({ answered: token === hash, disclosure: { aggregate: { respondents: 1 } } });
    }
    const report = accepted<{ surveys: { id: string; submissions: { status: string }[] }[] }>(await SURVEYS.rpc("room_report", { p_room_id: room.id }), "member moderation history");
    expect(report.surveys.find(row => row.id === s.id)?.submissions.filter(row => row.status === "hidden")).toHaveLength(2);
    accepted(await manage("set_survey_results_public", s, { p_public: false }), "hide live cloud aggregate");
    expect(toPublicSurvey((await snapshot()).survey)).toMatchObject({ disclosure: { state: "private" } });
    expect(toPublicSurvey((await snapshot(hash)).survey)).toMatchObject({ answered: true, disclosure: { state: "private" } });
    accepted(await manage("close_survey", s), "close private cloud");
    expect((await snapshot(hash)).survey).toBeNull();
  });
  it("ban transaction hides responses across the workspace and serializes a concurrent answer", async () => {
    const sibling = await makeRoom(workspace), s = await cloud(), hash = fakeHash();
    const actor = await makeParticipant(room.id, hash), sameActor = await makeParticipant(sibling.id, hash);
    const otherCloud = await makeSurvey(sibling.id, { p_kind: "word_cloud", p_mode: null, p_options: [], p_results_public: true });
    accepted(await manage("launch_survey", otherCloud), "launch sibling cloud");
    accepted(await send(s.id, actor, "Before ban"), "answer before ban");
    const [ban, racing] = await Promise.all([
      SURVEYS.rpc("ban_participant", { p_room_id: room.id, p_participant_id: actor, p_banned_by: "test-member" }),
      send(otherCloud.id, sameActor, "Racing"),
    ]);
    accepted(ban, "ban commits atomically");
    if (racing.error) expect(racing.error.message).toContain("participant_banned");
    const rows = accepted<{ status: string }[]>(await SURVEYS.from("survey_text_answers").select("status").in("participant_id", [actor, sameActor]), "post-ban response state");
    expect(rows.length).toBeGreaterThan(0); expect(rows.every(row => row.status === "hidden")).toBe(true);
    refused(await send(s.id, actor, "After ban"), "P0004", "participant_banned");
    accepted(await manage("close_survey", s), "close ban fixture");
  });
});

describe.skipIf(REASON_TO_SKIP)("word-cloud public-role denial", () => {
  beforeEach(async context => { if (!await publicKeyPreflight()) context.skip(); });
  it("an admitted public key cannot read submissions or call answer/hide/normalization functions", async () => {
    const client = publicClient();
    expect((await client.from("survey_text_answers").select("*")).error?.code).toBe("42501");
    const id = randomUUID();
    for (const denied of [await client.rpc("answer_word_cloud", { p_survey_id: id, p_participant_id: id, p_text: "Clear" }),
      await client.rpc("hide_survey_text", { p_room_id: id, p_survey_id: id, p_participant_id: id }),
      await client.rpc("normalize_survey_text", { p_text: " Clear " })]) expect(denied.error?.code).toBe("42501");
  });
});
