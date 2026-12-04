import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { dropWorkspaces, makeParticipant, makeRoom, makeWorkspace, REASON_TO_SKIP } from "./support/project";
import { accepted, makeSurvey, manage, optionsOf, refused, SURVEYS, type Survey } from "./support/surveys";

// Real development Postgres, already-applied migrations; fake Clerk identity.
// Every negative assertion names the actual constraint so another refusal cannot
// mask a dropped constraint. Referenced redundant UNIQUE keys are also pinned by
// the companion SQL catalog assertions (a duplicate id alone hits the PK first).
describe.skipIf(REASON_TO_SKIP)("survey database constraints (direct service inserts)", () => {
  const owned: string[] = [];
  let room: { id: string; code: string }, otherRoom: { id: string; code: string };
  let survey: Awaited<ReturnType<typeof makeSurvey>>, otherSurvey: Awaited<ReturnType<typeof makeSurvey>>;
  let participant: string, otherParticipant: string;
  beforeAll(async () => {
    const a = await makeWorkspace(), b = await makeWorkspace(); owned.push(a.id, b.id);
    room = await makeRoom(a.id); otherRoom = await makeRoom(b.id);
    participant = await makeParticipant(room.id); otherParticipant = await makeParticipant(otherRoom.id);
    survey = await makeSurvey(room.id, { p_mode: "multiple" });
    otherSurvey = await makeSurvey(otherRoom.id, { p_mode: "multiple" });
  });
  afterAll(() => dropWorkspaces(owned));

  function row(overrides: Record<string, unknown> = {}) {
    return { room_id: room.id, question: "A valid question", mode: "multiple", position: 99, ...overrides };
  }
  function response(overrides: Record<string, unknown> = {}) {
    return { survey_id: survey.id, participant_id: participant, option_id: survey.options[0].id, room_id: room.id, mode: "multiple", ...overrides };
  }

  it.each(["id", "room_id", "question", "kind", "results_public", "status", "position", "created_at"])("surveys.%s cannot be null", async column => {
    refused(await SURVEYS.from("surveys").insert(row({ [column]: null })), "23502", column);
  });
  it.each([
    ["empty question", { question: "" }, "surveys_question_check"],
    ["question longer than 200", { question: "x".repeat(201) }, "surveys_question_check"],
    ["unknown mode", { mode: "ranked" }, "surveys_kind_shape_check"],
    ["unknown status", { status: "paused", launched_at: "2026-09-16T10:00:00Z" }, "surveys_status_check"],
    ["draft with a launch time", { launched_at: "2026-09-16T10:00:00Z" }, "surveys_launched_check"],
    ["live without a launch time", { status: "live" }, "surveys_launched_check"],
    ["closed without a launch time", { status: "closed", closed_at: "2026-09-16T11:00:00Z" }, "surveys_launched_check"],
    ["draft with a close time", { closed_at: "2026-09-16T11:00:00Z" }, "surveys_closed_check"],
    ["live with a close time", { status: "live", launched_at: "2026-09-16T10:00:00Z", closed_at: "2026-09-16T11:00:00Z" }, "surveys_closed_check"],
    ["closed without a close time", { status: "closed", launched_at: "2026-09-16T10:00:00Z" }, "surveys_closed_check"],
  ] as const)("refuses %s", async (_label, overrides, constraint) => {
    refused(await SURVEYS.from("surveys").insert(row(overrides)), "23514", constraint);
  });
  it("surveys must reference an existing room", async () => {
    refused(await SURVEYS.from("surveys").insert(row({ room_id: randomUUID() })), "23503", "surveys_room_id_fkey");
  });
  it("survey ids and room/request keys cannot be duplicated", async () => {
    refused(await SURVEYS.from("surveys").insert(row({ id: survey.id })), "23505", "surveys_pkey");
    refused(await SURVEYS.from("surveys").insert(row({ request_id: survey.request_id })), "23505", "surveys_request_key");
    const sameKeyOtherRoom = await makeSurvey(otherRoom.id, { p_request_id: survey.request_id });
    expect(sameKeyOtherRoom.id, "request ids are scoped to the room").not.toBe(survey.id);
  });
  it("direct writes may leave two surveys live in the same room", async () => {
    const sibling = await makeSurvey(room.id);
    accepted(await manage("launch_survey", survey), "launch fixture");
    const second = accepted<Survey>(await SURVEYS.from("surveys").update({ status: "live", launched_at: new Date().toISOString() })
      .eq("id", sibling.id).select("*").single(), "no one-live index remains");
    expect(second.status).toBe("live");
    const live = accepted<Survey[]>(await SURVEYS.from("surveys").select("*").eq("room_id", room.id).eq("status", "live"), "two live rows");
    expect(live.map(item => item.id).sort()).toEqual([survey.id, sibling.id].sort());
    accepted(await manage("close_survey", survey), "close fixture");
    accepted(await manage("close_survey", sibling), "close sibling fixture");
  });

  it.each(["id", "survey_id", "position", "label"])("survey_options.%s cannot be null", async column => {
    refused(await SURVEYS.from("survey_options").insert({ survey_id: survey.id, position: 3, label: "Third", [column]: null }), "23502", column);
  });
  it.each(["", "x".repeat(81), " First", "Second "])("rejects invalid/untrimmed option label %j", async label => {
    refused(await SURVEYS.from("survey_options").insert({ survey_id: survey.id, position: 3, label }), "23514", "survey_options_label_check");
  });
  it("options require a survey, a unique id, a unique position and a unique trimmed label", async () => {
    refused(await SURVEYS.from("survey_options").insert({ survey_id: randomUUID(), position: 1, label: "Valid" }), "23503", "survey_options_survey_id_fkey");
    refused(await SURVEYS.from("survey_options").insert({ id: survey.options[0].id, survey_id: otherSurvey.id, position: 3, label: "Unique label" }), "23505", "survey_options_pkey");
    refused(await SURVEYS.from("survey_options").insert({ survey_id: survey.id, position: 1, label: "Unique label" }), "23505", "survey_options_position_key");
    refused(await SURVEYS.from("survey_options").insert({ survey_id: survey.id, position: 3, label: "First" }), "23505", "survey_options_label_key");
  });
  it("a survey cannot commit without at least two options", async () => {
    refused(await SURVEYS.from("surveys").insert(row()), "23514", "survey_options_count");
  });
  it("a direct option delete cannot reduce two to one", async () => {
    refused(await SURVEYS.from("survey_options").delete().eq("id", survey.options[0].id), "23514", "survey_options_count");
    expect(await optionsOf(survey.id), "failed delete rolls back").toHaveLength(2);
  });
  it("a direct option insert cannot increase eight to nine", async () => {
    const eight = await makeSurvey(room.id, { p_options: Array.from({ length: 8 }, (_, i) => `Option ${i}`) });
    refused(await SURVEYS.from("survey_options").insert({ survey_id: eight.id, position: 9, label: "Ninth" }), "23514", "survey_options_count");
    expect(await optionsOf(eight.id), "failed ninth insert rolls back").toHaveLength(8);
  });
  it("reparenting an option checks the old survey too", async () => {
    refused(await SURVEYS.from("survey_options").update({ survey_id: otherSurvey.id, position: 3, label: "Moved" }).eq("id", survey.options[0].id), "23514", "survey_options_count");
  });

  it.each(["survey_id", "participant_id", "option_id", "room_id", "mode", "created_at"])("survey_answers.%s cannot be null (composite FKs cannot be bypassed)", async column => {
    refused(await SURVEYS.from("survey_answers").insert(response({ [column]: null })), "23502", column);
  });
  it("the survey and denormalized room must agree", async () => {
    // Participant and room agree with one another: only survey/room is wrong.
    refused(await SURVEYS.from("survey_answers").insert(response({ participant_id: otherParticipant, room_id: otherRoom.id })), "23503", "survey_answers_survey_room_fkey");
  });
  it("a foreign participant cannot answer with a local survey/room", async () => {
    refused(await SURVEYS.from("survey_answers").insert(response({ participant_id: otherParticipant })), "23503", "survey_answers_participant_room_fkey");
  });
  it("a claimed answer mode must equal the survey mode", async () => {
    refused(await SURVEYS.from("survey_answers").insert(response({ mode: "single" })), "23503", "survey_answers_survey_mode_fkey");
  });
  it("a foreign option cannot be attached to a local survey", async () => {
    refused(await SURVEYS.from("survey_answers").insert(response({ option_id: otherSurvey.options[0].id })), "23503", "survey_answers_option_survey_fkey");
  });
  it("the answer primary key refuses a second copy of the same selection", async () => {
    accepted(await SURVEYS.from("survey_answers").insert(response()), "first multiple-mode direct answer");
    refused(await SURVEYS.from("survey_answers").insert(response()), "23505", "survey_answers_pkey");
  });
  it("single mode permits one choice even through direct inserts", async () => {
    const single = await makeSurvey(room.id);
    const first = { survey_id: single.id, room_id: room.id, participant_id: participant, option_id: single.options[0].id, mode: "single" };
    accepted(await SURVEYS.from("survey_answers").insert(first), "first single-mode direct answer");
    refused(await SURVEYS.from("survey_answers").insert({ ...first, option_id: single.options[1].id }), "23505", "survey_answers_single_key");
  });
  it("cardinality checks permit whole-survey cascades", async () => {
    const draft = await makeSurvey(room.id);
    accepted(await manage("delete_survey", draft), "deleting a survey cascades its options without a false cardinality refusal");
    expect(await optionsOf(draft.id)).toEqual([]);
  });
});
