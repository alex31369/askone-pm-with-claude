import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { toPublicSurvey } from "@/lib/surveys";
import { dropWorkspaces, fakeHash, makeParticipant, makeRoom, makeWorkspace, REASON_TO_SKIP } from "./support/project";
import { accepted, answer, createArgs, makeSurvey, manage, optionsOf, refused, SURVEYS } from "./support/surveys";

// Real applied development PostgreSQL constraints/RPCs and the public allowlist.
// Fake Clerk IDs; no browser, migration execution, production access or SQL shim.
describe.skipIf(REASON_TO_SKIP)("J1a survey kind, measurement and correctness contracts", () => {
  const owned: string[] = [];
  let room: { id: string; code: string }, otherRoom: { id: string; code: string };
  let base: Awaited<ReturnType<typeof makeSurvey>>, foreign: Awaited<ReturnType<typeof makeSurvey>>;
  beforeAll(async () => {
    const a = await makeWorkspace(), b = await makeWorkspace(); owned.push(a.id, b.id);
    room = await makeRoom(a.id); otherRoom = await makeRoom(b.id);
    base = await makeSurvey(room.id); foreign = await makeSurvey(otherRoom.id);
  });
  afterAll(() => dropWorkspaces(owned));
  const forbidden = ["choice", "rating", "word_cloud"].flatMap(kind =>
    ["single", "multiple", null].flatMap(mode => [false, true].flatMap(correct => {
      const allowed = kind === "choice" ? mode !== null && (!correct || mode === "single")
        : kind === "rating" ? mode === "single" && !correct : mode === null && !correct;
      return allowed ? [] : [{ kind, mode, correct }];
    })));
  it.each(forbidden)("the database refuses $kind / $mode / correctness=$correct directly", async ({ kind, mode, correct }) => {
    refused(await SURVEYS.from("surveys").update({ kind, mode, correct_option_id: correct ? base.options[0].id : null })
      .eq("id", base.id), "23514", "surveys_kind_shape_check");
  });
  it.each(["quiz", "unknown"])("refuses %s as a database kind", async kind => {
    refused(await SURVEYS.from("surveys").update({ kind }).eq("id", base.id), "23514", "surveys_kind_shape_check");
  });
  it("a quiz key must reference an option in that exact survey and can be replaced in a draft transaction", async () => {
    for (const correct_option_id of [randomUUID(), foreign.options[0].id])
      refused(await SURVEYS.from("surveys").update({ correct_option_id }).eq("id", base.id), "23503", "surveys_correct_option_fkey");
    const quiz = await makeSurvey(room.id, { p_correct_position: 2 });
    const edited = accepted<{ correct_option_id: string }>(await manage("update_survey", quiz, {
      p_question: "Edited quiz", p_mode: "single", p_results_public: false, p_options: ["New A", "New B", "New C"], p_correct_position: 3,
    }), "deferred composite FK permits replacement of the former correct option");
    expect(edited.correct_option_id).toBe((await optionsOf(quiz.id))[2].id);
    accepted(await manage("delete_survey", quiz), "quiz/option cyclic FK permits whole-survey deletion");
  });
  it("stores an optionless word cloud with no mode, score or answer key", async () => {
    const cloud = accepted<{ id: string }>(await SURVEYS.from("surveys").insert({
      room_id: room.id, question: "One word?", kind: "word_cloud", mode: null, position: 99,
    }).select("id").single(), "word-cloud model accepts zero options at commit");
    refused(await SURVEYS.from("survey_options").insert({ survey_id: cloud.id, label: "Not a cloud option", position: 1 }),
      "23514", "survey_options_count");
    refused(await SURVEYS.from("surveys").update({ kind: "word_cloud", mode: null }).eq("id", base.id),
      "23514", "survey_options_count");
  });
  it.each([5, 10])("rating %s stores a complete distinct score set and computes its average independently of order/label", async range => {
    const scores = Array.from({ length: range }, (_, index) => index + 1);
    const s = await makeSurvey(room.id, { p_kind: "rating", p_options: scores.map(String), p_scores: scores,
      p_rating_min_label: "<script>Low</script>", p_rating_max_label: "" });
    const actor = await makeParticipant(room.id), second = await makeParticipant(room.id);
    accepted(await manage("launch_survey", s), "launch rating");
    accepted(await answer(s.id, actor, [s.options[0].id]), "low score");
    accepted(await answer(s.id, second, [s.options[range - 1].id]), "high score");
    const read = async () => accepted<{ average: number; respondents: number; options: { score: number }[] }>(
      await manage("survey_results", s), "rating aggregate");
    expect(await read()).toMatchObject({ average: (1 + range) / 2, respondents: 2 });
    // Deliberately bypass frozen-draft application editing to isolate the stored
    // measurement invariant. Intermediate positions avoid the immediate UNIQUE.
    accepted(await SURVEYS.from("survey_options").update({ position: 99, label: "Presentation only" }).eq("id", s.options[0].id), "move low score");
    accepted(await SURVEYS.from("survey_options").update({ position: 1 }).eq("id", s.options[range - 1].id), "move high score");
    accepted(await SURVEYS.from("survey_options").update({ position: range }).eq("id", s.options[0].id), "finish reorder");
    expect((await read()).average).toBe((1 + range) / 2);
    accepted(await manage("close_survey", s), "close rating");
  });
  it("direct writes cannot leave missing/repeated/out-of-range scores or a rating with a sixth option", async () => {
    const s = await makeSurvey(room.id, { p_kind: "rating", p_options: ["1", "2", "3", "4", "5"], p_scores: [1, 2, 3, 4, 5] });
    refused(await SURVEYS.from("survey_options").update({ score: null }).eq("id", s.options[0].id), "23514", "survey_options_count");
    refused(await SURVEYS.from("survey_options").update({ score: 2 }).eq("id", s.options[0].id), "23505", "survey_options_score_key");
    refused(await SURVEYS.from("survey_options").update({ score: 6 }).eq("id", s.options[0].id), "23514", "survey_options_count");
    refused(await SURVEYS.from("survey_options").update({ score: 11 }).eq("id", s.options[0].id), "23514", "survey_options_score_check");
    refused(await SURVEYS.from("survey_options").insert({ survey_id: s.id, position: 6, label: "6", score: 6 }), "23514", "survey_options_count");
    refused(await SURVEYS.from("survey_options").update({ score: 1 }).eq("id", base.options[0].id), "23514", "survey_options_count");
    refused(await SURVEYS.from("surveys").update({ rating_min_label: " Label " }).eq("id", s.id), "23514", "surveys_rating_labels_check");
  });
  it.each(["rating", "quiz"])("%s has immutable answers, identical retries, room/token scope and draft replay", async type => {
    const args = createArgs(room.id, type === "rating" ? { p_kind: "rating", p_options: ["1", "2", "3", "4", "5"], p_scores: [1, 2, 3, 4, 5] }
      : { p_correct_position: 1 });
    const created = accepted<{ id: string; room_id: string }>(await SURVEYS.rpc("create_survey", args), "create kind");
    const options = await optionsOf(created.id), actor = await makeParticipant(room.id), outsider = await makeParticipant(otherRoom.id);
    accepted(await manage("launch_survey", created), "launch kind");
    accepted(await answer(created.id, actor, [options[0].id]), "first immutable answer");
    accepted(await answer(created.id, actor, [options[0].id]), "identical answer retry");
    refused(await answer(created.id, actor, [options[1].id]), "P0001", "already_answered");
    refused(await answer(created.id, outsider, [options[0].id]), "PT404", "question_not_in_room");
    const fresh = await makeParticipant(room.id);
    refused(await answer(created.id, fresh, [foreign.options[0].id]), "PT404", "survey_option_not_found");
    refused(await manage("survey_results", created, { p_room_id: otherRoom.id }), "PT404", "survey_not_found");
    refused(await manage("update_survey", created, { p_room_id: otherRoom.id, p_question: "Forged", p_mode: "single", p_results_public: false, p_options: ["A", "B"] }),
      "PT404", "survey_not_found");
    expect(accepted<{ id: string }>(await SURVEYS.rpc("create_survey", args), "creation retry after launch").id).toBe(created.id);
    accepted(await manage("close_survey", created), "close kind");
  });
  it.each([false, true])("a quiz key is withheld live; a closed quiz appears only with results_public=%s", async resultsPublic => {
    const hash = fakeHash(), participant = await makeParticipant(room.id, hash);
    const quiz = await makeSurvey(room.id, { p_correct_position: 2, p_results_public: resultsPublic });
    accepted(await manage("launch_survey", quiz), "launch quiz");
    accepted(await answer(quiz.id, participant, [quiz.options[0].id]), "quiz answer");
    const read = async (token?: string) => accepted<{ survey: unknown }>(await SURVEYS.rpc("public_room_snapshot", {
      p_code: room.code, ...(token ? { p_token_hash: token } : {}),
    }), "quiz snapshot");
    for (const token of [undefined, hash]) {
      const raw = (await read(token)).survey;
      expect(raw).not.toHaveProperty("correctOptionId");
      expect(toPublicSurvey(raw)).not.toHaveProperty("answerKey");
    }
    accepted(await manage("close_survey", quiz), "close quiz");
    for (const token of [undefined, hash]) {
      const raw = (await read(token)).survey, mapped = toPublicSurvey(raw);
      if (resultsPublic) expect(mapped).toMatchObject({ status: "closed", answerKey: { correctOptionId: quiz.options[1].id }, disclosure: { state: "visible" } });
      else { expect(raw).toBeNull(); expect(mapped).toBeNull(); }
    }
  });
});
