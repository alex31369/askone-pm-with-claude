"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { env } from "@/lib/env";
import { oneTimeLinkCode } from "@/lib/qr";
import type { ActionResult } from "@/app/actions";
import { db } from "@/lib/db";
import { INVALID_SURVEY, surveyErrorMessage } from "@/lib/survey-errors";
import { surveyInput, surveyWriteArgs, type SurveyInput } from "@/lib/validation";
import { CrossOrigin } from "@/lib/request";
import { closeZoomRoom, issueZoomHostHandoff, zoomSurveyRoom, issueZoomKeepTicket, moderateZoomQuestion, startZoomRoom,
  ZoomHostRequired, ZoomResourceNotFound, ZoomStartIpUnavailable, type ZoomStartInput } from "@/lib/zoom-host";

/** The host panel renders on both meeting surfaces (Zoom and, since the Meet
 *  sign-in, Google Meet); a write refreshes both. */
function revalidateHostPanels() {
  revalidatePath("/embed/zoom");
  revalidatePath("/embed/meet");
}

function refusal(error: unknown): { error: string } {
  if (error instanceof ZoomHostRequired) return { error: "Reload AskOne in your meeting to restore access to your rooms. Cookies let us recognize them." };
  if (error instanceof ZoomResourceNotFound) return { error: "This room or waiting question is no longer available to you. Reload the panel." };
  if (error instanceof ZoomStartIpUnavailable) return { error: "Could not start a room from this connection. Try again later." };
  if (error instanceof CrossOrigin || error instanceof z.ZodError) return { error: "Could not accept this request. Reload the panel and try again." };
  throw error;
}

export async function startZoom(input: ZoomStartInput) {
  try {
    const result = await startZoomRoom(input);
    if (result.kind === "started") revalidateHostPanels();
    return result;
  } catch (error) { return refusal(error); }
}
export async function closeZoom(code: string) {
  try { await closeZoomRoom(code); revalidateHostPanels(); return { ok: true as const }; }
  catch (error) { return refusal(error); }
}
export async function moderateZoom(code: string, questionId: string, approve: boolean) {
  try { await moderateZoomQuestion(code, questionId, approve); revalidateHostPanels(); return { ok: true as const }; }
  catch (error) { return refusal(error); }
}
/** A link the host copies out of Zoom. Zoom's app webview blocks
 * `window.open`, so nothing here tries to open it. */
function linkOut(path: string) {
  return { url: new URL(path, env().APP_URL).toString() };
}
/** The keep link also carries its QR drawing, so a host can sign up on a phone. */
async function linkOutWithQr(path: string) {
  const { url } = linkOut(path);
  const qr = await oneTimeLinkCode(url);
  return { url, qr: { path: qr.path, size: qr.size, quiet: qr.quiet } };
}
export async function issueZoomKeep(code?: string) {
  try {
    const { ticket } = await issueZoomKeepTicket(code);
    return await linkOutWithQr(`/k/${ticket}`);
  } catch (error) { return refusal(error); }
}
/** The admin link (`/h/<code>`) has no QR (owner, `2026-10-06`): it hands over
 * the room, so the panel shows it only to copy onto the host's own screen. */
export async function issueZoomHostLink() {
  try {
    const { ticket } = await issueZoomHostHandoff();
    return linkOut(`/h/${ticket}`);
  } catch (error) { return refusal(error); }
}

/* ── surveys on the host's own anonymous room (L2) ─────────────────────────
   Same signatures as the console's survey actions, so the one editor and
   panel run unchanged inside `SurveyActionsProvider`. Authorization is the
   Zoom host credential on the room's code; the writes are the console's SQL. */

type SurveyResult = ActionResult;

async function zoomSurveyWrite(code: string, write: (roomId: string) => PromiseLike<{ error: { message: string; code?: string } | null }>): Promise<SurveyResult> {
  try {
    const room = await zoomSurveyRoom(code);
    if (room.limited) return room.limited;
    const { error } = await write(room.roomId);
    if (error) {
      const message = surveyErrorMessage(error);
      if (message === "not_found") return refusal(new ZoomResourceNotFound("room_not_found"));
      if (message) return { error: message };
      throw error;
    }
    revalidateHostPanels();
    revalidatePath(`/r/${room.code}`);
    revalidatePath(`/r/${room.code}/projector`);
    return { ok: true };
  } catch (error) { return refusal(error); }
}

const surveyId = z.uuid();

export async function zoomCreateSurvey(code: string, input: SurveyInput, requestId: string): Promise<SurveyResult> {
  const parsed = surveyInput.safeParse(input);
  if (!parsed.success) return { error: INVALID_SURVEY };
  const request = z.uuid().safeParse(requestId);
  if (!request.success) return { error: "Reload the panel and try creating the survey again." };
  return zoomSurveyWrite(code, roomId => db().rpc("create_survey", { p_room_id: roomId, ...surveyWriteArgs(parsed.data), p_request_id: request.data }));
}
export async function zoomUpdateSurvey(code: string, id: string, input: SurveyInput): Promise<SurveyResult> {
  const parsed = surveyInput.safeParse(input);
  if (!parsed.success) return { error: INVALID_SURVEY };
  const survey = surveyId.safeParse(id);
  if (!survey.success) return refusal(new ZoomResourceNotFound("room_not_found"));
  return zoomSurveyWrite(code, roomId => db().rpc("update_survey", { p_room_id: roomId, p_survey_id: survey.data, ...surveyWriteArgs(parsed.data) }));
}
export async function zoomSetSurveyResultsPublic(code: string, id: string, resultsPublic: boolean): Promise<SurveyResult> {
  const survey = surveyId.safeParse(id), visible = z.boolean().safeParse(resultsPublic);
  if (!survey.success || !visible.success) return { error: "Choose whether participants see results." };
  return zoomSurveyWrite(code, roomId => db().rpc("set_survey_results_public", { p_room_id: roomId, p_survey_id: survey.data, p_public: visible.data }));
}
/** Word clouds are not screened by the AI, so the host can hide a word. */
export async function zoomHideSurveyText(code: string, id: string, participantId: string): Promise<SurveyResult> {
  const survey = surveyId.safeParse(id), participant = surveyId.safeParse(participantId);
  if (!survey.success || !participant.success) return refusal(new ZoomResourceNotFound("room_not_found"));
  return zoomSurveyWrite(code, roomId => db().rpc("hide_survey_text", { p_room_id: roomId, p_survey_id: survey.data, p_participant_id: participant.data }));
}
function zoomSurveyChange(operation: "launch_survey" | "close_survey" | "delete_survey") {
  return async (code: string, id: string): Promise<SurveyResult> => {
    const survey = surveyId.safeParse(id);
    if (!survey.success) return refusal(new ZoomResourceNotFound("room_not_found"));
    return zoomSurveyWrite(code, roomId => db().rpc(operation, { p_room_id: roomId, p_survey_id: survey.data }));
  };
}
export async function zoomLaunchSurvey(code: string, id: string) { return zoomSurveyChange("launch_survey")(code, id); }
export async function zoomCloseSurvey(code: string, id: string) { return zoomSurveyChange("close_survey")(code, id); }
export async function zoomDeleteSurvey(code: string, id: string) { return zoomSurveyChange("delete_survey")(code, id); }
