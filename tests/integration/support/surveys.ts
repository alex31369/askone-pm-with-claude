import { randomUUID } from "node:crypto";
import type { PostgrestError, SupabaseClient } from "@supabase/supabase-js";
import { expect } from "vitest";
import { SERVER } from "./project";

// Stage 1 is deliberately written before the owner applies migrations and
// regenerates Database. Keep this escape hatch test-only, not in application code.
export const SURVEYS = SERVER as unknown as SupabaseClient;
export type Survey = {
  id: string; room_id: string; question: string; mode: "single" | "multiple";
  results_public: boolean; status: "draft" | "live" | "closed"; position: number;
  created_at: string; launched_at: string | null; closed_at: string | null; request_id: string | null;
};
export type Option = { id: string; survey_id: string; position: number; label: string };
export type Results = { respondents: number; options: (Omit<Option, "survey_id"> & { count: number })[] };
export type PublicSurvey = {
  id: string; question: string; mode: string; status: string; resultsPublic: boolean;
  options: (Omit<Option, "survey_id"> & { count?: number })[]; respondents?: number; mine: string[];
};
export type SurveySnapshot = { room: { status: string }; survey: PublicSurvey | null; surveys: PublicSurvey[]; banned: boolean };

export function accepted<T>(result: { data: unknown; error: PostgrestError | null }, invariant: string): T {
  expect(result.error, invariant).toBeNull();
  return result.data as T;
}
export function refused(result: { error: PostgrestError | null; status?: number }, code: string, invariant: string) {
  expect(result.error?.code, invariant).toBe(code);
  if (code === "PT404") {
    expect(result.error?.message, invariant).toBe(invariant);
    expect(result.status, `${invariant}: forged and missing ids must return HTTP 404`).toBe(404);
  } else {
    expect(result.error?.message, invariant).toContain(invariant);
  }
}
export function createArgs(roomId: string, overrides: Record<string, unknown> = {}) {
  return {
    p_room_id: roomId, p_question: "Which approach?", p_mode: "single", p_results_public: false,
    p_options: ["First", "Second"], p_request_id: randomUUID(), ...overrides,
  };
}
export async function makeSurvey(roomId: string, overrides: Record<string, unknown> = {}) {
  const survey = accepted<Survey>(await SURVEYS.rpc("create_survey", createArgs(roomId, overrides)), "create_survey fixture must commit with 2..8 options");
  return { ...survey, options: await optionsOf(survey.id) };
}
export async function optionsOf(surveyId: string) {
  return accepted<Option[]>(await SURVEYS.from("survey_options").select("*").eq("survey_id", surveyId).order("position"), "survey option read");
}
export function answer(surveyId: string, participantId: string, optionIds: (string | null)[] | null) {
  return SURVEYS.rpc("answer_survey", { p_survey_id: surveyId, p_participant_id: participantId, p_option_ids: optionIds });
}
export function manage(name: string, survey: Pick<Survey, "id" | "room_id">, overrides: Record<string, unknown> = {}) {
  return SURVEYS.rpc(name, { p_survey_id: survey.id, p_room_id: survey.room_id, ...overrides });
}
