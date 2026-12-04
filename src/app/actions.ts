"use server";

import { deliverCloseEmail, recipientHash } from "@/lib/close-email";
import { z } from "zod";
import { INVALID_SURVEY, surveyErrorMessage } from "@/lib/survey-errors";
import { rateLimit } from "@/lib/rate-limit";
import { revalidatePath } from "next/cache";
import { notFound, redirect } from "next/navigation";
import { NotAllowed, requireWorkspaceAccess } from "@/lib/authz";
import { db } from "@/lib/db";
import { MAX_PREPARED_ROOMS } from "@/lib/limits";
import { assertSameOrigin } from "@/lib/request";
import { newRoomCode } from "@/lib/room-code";
import { DEFAULT_ROOM_NAME } from "@/lib/room-request";
import { currentWorkspace, resolveRoom, resolveRoomById, roomView } from "@/lib/rooms";
import type { PublicSurvey } from "@/lib/surveys";
import {
  displayName,
  questionAnswer,
  questionBody,
  roomCode,
  roomDescription,
  roomName,
  roomSchedule,
  preparedRoomInput,
  moderationConfirmation,
  roomModerationInput,
  type ModerationConfirmation,
  type RoomModerationInput,
  surveyInput,
  surveyWriteArgs,
  surveyAnswer,
  wordCloudAnswer,
  type SurveyInput,
  type PreparedRoomInput,
  id as uuid,
} from "@/lib/validation";
import { canonicalizeTimeZone, instantToWallTime } from "@/lib/time";
import { type Visitor, CookiesRequired, ParticipantBanned, RoomFull, RoomNotOpen, requireVisitor, visitorTokenHash } from "@/lib/visitor";
import { participantBanExpiry, participantBanMessage } from "@/lib/ban";
import { moderationClassifier, moderationContext, moderationStatus, nameModerationOutcome } from "@/lib/moderation-ai";
import { hasBlocklistedWord } from "@/lib/moderation-blocklist";
import {
  NAME_MODERATION_REFUSAL,
  NAME_MODERATION_SANCTION,
  nameModerationBlockedMessage,
} from "@/lib/moderation-copy";

/* Every mutation. Each one: check the origin, resolve the thing from its public
   id, check who is allowed (`requireWorkspaceAccess` for a member,
   `requireVisitor` for the anonymous public — never both), then write.

   A refusal a person can act on comes back as `{ error }`; a refusal that
   means the caller is somewhere they should not be is a 404 or a throw. */

export type ActionResult =
  | { ok: true; votes?: number; voted?: boolean; pending?: boolean; bannedUntil?: string }
  | { error: string; retryAfter?: number; nameBlockedUntil?: string };

/** Answering is the one participant action whose own result the screen draws,
 *  so it gets its own type rather than widening `ActionResult`.
 *
 *  Why it has to: a live revealed survey withholds its counts from a visitor
 *  who has not answered (the third DTO shape). So the moment
 *  the client marked its own answer optimistically, the card had a choice and
 *  no totals — it rendered bare text options, and the bars only appeared on the
 *  *next* round trip, two or three seconds later. Two layout shifts for one tap.
 *  Returning the survey the write just changed collapses that to one.
 *
 *  What makes it safe is where the value comes from rather than this type:
 *  `roomView` reads `public_room_snapshot` under this visitor's own token hash,
 *  and `toPublicSurvey` picks the shape they are entitled to. It is the same
 *  object the next poll would hand them; it is simply handed over sooner. A
 *  survey this participant may not see comes back withheld here exactly as it
 *  does there, because neither decision is taken in this file. */
export type AnswerResult =
  | { ok: true; survey: PublicSurvey | null }
  | { error: string; retryAfter?: number };

/** The one survey a just-committed answer changed, as its own author may now
 *  see it. Null when the room or the survey has moved on underneath the write —
 *  the caller keeps its optimistic receipt and the next poll reconciles.
 *
 *  This is a second read on a write path, which is the cost of the round trip it
 *  removes from the audience's phone. It is the query the page was about to run
 *  anyway; what changes is that it runs here, once, instead of over the network. */
async function answeredSurvey(code: string, surveyId: string): Promise<PublicSurvey | null> {
  const view = await roomView(code);
  return view?.surveys.find(survey => survey.id === surveyId) ?? null;
}

const NO_ROOM = "This room isn’t open.";
const CLOSED = "This room is closed — the host stopped taking questions.";
const PREPARED = "This room hasn’t opened yet.";
const bannedRefusal = (message: string) => participantBanMessage(participantBanExpiry(message));

/* ── the host and the moderator ─────────────────────────────────────────── */

export type OpenRoomState = { error?: string; retryAfter?: number };

export async function duplicateRoom(form: FormData): Promise<ActionResult & { code?: string }> {
  await assertSameOrigin();
  const resolved = await resolveRoomById(uuid.parse(form.get("roomId")));
  if (!resolved) notFound();
  const current = await preparedRoomAccess(resolved);
  const limited = await rateLimit(resolved.workspace.id, current.caller.userId, "room", 30);
  if (limited) return limited;
  const request = uuid.safeParse(form.get("requestId"));
  if (!request.success) return { error: "Refresh the page and try duplicating again." };
  for (let attempt = 0; attempt < 5; attempt++) {
    const { data, error } = await db().rpc("duplicate_room", {
      p_workspace_id: resolved.workspace.id, p_source_room_id: resolved.room.id,
      p_code: newRoomCode(), p_request_id: request.data, p_prepared_limit: MAX_PREPARED_ROOMS,
      p_ai_allowance: current.entitlements.aiQuestionLimit,
    });
    if (!error) {
      revalidatePath("/rooms");
      return { ok: true, code: data.code };
    }
    if (error.message.includes("prepared_room_limit_reached")) return { error: `You already have ${MAX_PREPARED_ROOMS} upcoming rooms. Open or delete one first.` };
    if (error.message.includes("request_conflict")) return { error: "This retry differs from the original room. Refresh and try again." };
    if (error.code === "PT404") notFound();
    if (!error.message.includes("rooms_code_key")) throw error;
  }
  return { error: "Couldn’t find a free join code. Try again." };
}

export async function openRoom(_prev: OpenRoomState, form: FormData): Promise<OpenRoomState> {
  await assertSameOrigin();

  const current = await currentWorkspace();
  if (!current) redirect("/sign-in");
  requireWorkspaceAccess(current.workspace, current.caller, "room:manage");
  const limited = await rateLimit(current.workspace.id, current.caller.userId, "room", 30);
  if (limited) return limited;

  const parsed = roomName.safeParse(form.get("name") ?? "");
  if (!parsed.success) return { error: `A room name is at most 80 characters.` };
  const name = parsed.data || DEFAULT_ROOM_NAME;
  const intent = z.enum(["open", "prepare"]).safeParse(form.get("intent") ?? "open");
  if (!intent.success) return { error: "Choose Open now or Prepare." };
  const requestId = uuid.safeParse(form.get("requestId"));
  if (!requestId.success) return { error: "Refresh the page and try creating this room again." };
  // Starts is informational for prepared rooms. Opening now deliberately does
  // not parse it: even an unfinished date field must not prevent opening.
  const schedule = intent.data === "prepare" ? roomSchedule.safeParse({
    startsAt: form.get("startsAt") ?? "", startsTz: form.get("startsTz") ?? "",
  }) : null;
  if (schedule && !schedule.success) return { error: "Enter a valid start date and time zone." };

  // The initial choice is stored on the row. Later changes require an explicit
  // confirmation and a locked queue recheck in set_room_moderation. A missing
  // field means this form never offered the choice: default to holding questions.
  const moderation = z.enum(["none", "manual", "ai"]).safeParse(form.get("moderation") ??
    (form.get("moderated") !== null || !form.has("moderated-present") ? "manual" : "none"));
  if (!moderation.success) return { error: "Choose No moderation, Manual or AI moderation." };

  for (let attempt = 0; attempt < 5; attempt += 1) {
    const common = {
      p_workspace_id: current.workspace.id,
      p_code: newRoomCode(),
      p_name: name,
      p_moderated: moderation.data !== "none",
      p_moderation: moderation.data,
      p_ai_allowance: moderation.data === "ai" ? current.entitlements.aiQuestionLimit : undefined,
      p_request_id: requestId.data,
    };
    const { error } = intent.data === "prepare" ? await db().rpc("prepare_room", {
      ...common,
      p_prepared_limit: MAX_PREPARED_ROOMS,
      // These defaults mean no schedule; quota is always explicitly supplied.
      p_starts_at: schedule?.success ? schedule.data.startsAt ?? undefined : undefined,
      p_starts_tz: schedule?.success ? schedule.data.startsTz ?? undefined : undefined,
    }) : await db().rpc("open_room", {
      ...common,
      p_participant_cap: current.entitlements.participantCap,
      p_branding: current.entitlements.branding,
      // The plan says how many; the transaction counts and refuses.
      p_open_limit: current.entitlements.openRoomLimit,
    });

    if (!error) {
      revalidatePath("/rooms");
      return {};
    }

    if (error.message.includes("prepared_room_limit_reached")) {
      return { error: `You already have ${MAX_PREPARED_ROOMS} upcoming rooms. Open or delete one first.` };
    }
    if (error.message.includes("room_limit_reached")) {
      return { error: atLimit(current.entitlements.openRoomLimit) };
    }
    if (error.message.includes("request_conflict")) {
      return { error: "This retry differs from the original room. Edit it and try again." };
    }
    // A code collision is a retry, not a failure.
    if (!error.message.includes("rooms_code_key")) throw error;
  }

  return { error: "Couldn’t find a free join code. Try again." };
}

/** Opening a prepared room stamps today's session allowance, not the allowance
 * from when its shareable link was created. SQL makes the retry idempotent. */
export async function openPreparedRoom(form: FormData): Promise<ActionResult> {
  await assertSameOrigin();
  const resolved = await resolveRoomById(uuid.parse(form.get("roomId")));
  const current = await preparedRoomAccess(resolved);
  const limited = await rateLimit(resolved!.workspace.id, current.caller.userId, "room", 30);
  if (limited) return limited;
  const { error } = await db().rpc("open_prepared_room", {
    p_room_id: resolved!.room.id,
    p_open_limit: current.entitlements.openRoomLimit,
    p_branding: current.entitlements.branding,
    p_participant_cap: current.entitlements.participantCap,
  });
  if (error) {
    if (error.message.includes("room_limit_reached")) return { error: atLimit(current.entitlements.openRoomLimit) };
    return preparedRoomError(error);
  }
  revalidateRoom(resolved!.room.code);
  return { ok: true };
}

export async function updatePreparedRoom(code: string, input: PreparedRoomInput): Promise<ActionResult> {
  await assertSameOrigin();
  const resolved = await resolveRoom(roomCode.parse(code));
  const current = await preparedRoomAccess(resolved);
  const limited = await rateLimit(resolved!.workspace.id, current.caller.userId, "room", 30);
  if (limited) return limited;
  const parsed = preparedRoomInput.safeParse(input);
  if (!parsed.success) return { error: "Use a room name of at most 80 characters and a valid start date." };
  const schedule = roomSchedule.safeParse(parsed.data);
  if (!schedule.success) return { error: "Enter a valid start date and time zone." };
  let startsAt = schedule.data.startsAt;
  const startsTz = schedule.data.startsTz;
  // The repeated autumn hour has two instants but one wall-time string. Saving
  // an unrelated field must retain a stored later occurrence. A changed wall
  // time or zone is a new choice and uses the documented compatible policy.
  if (startsAt && startsTz && resolved!.room.starts_at && resolved!.room.starts_tz &&
    canonicalizeTimeZone(resolved!.room.starts_tz) === startsTz &&
    instantToWallTime(resolved!.room.starts_at, startsTz) === parsed.data.startsAt) {
    startsAt = resolved!.room.starts_at;
  }
  const { error } = await db().rpc("update_prepared_room", {
    p_room_id: resolved!.room.id,
    p_name: parsed.data.name || DEFAULT_ROOM_NAME,
    // Omission invokes SQL's null schedule defaults, including when clearing.
    p_starts_at: startsAt ?? undefined, p_starts_tz: startsTz ?? undefined,
  });
  if (error) return preparedRoomError(error);
  revalidateRoom(resolved!.room.code);
  return { ok: true };
}

/** Name edits are independent of moderation and the prepared-only schedule. */
export async function updateRoomName(code: string, name: string): Promise<ActionResult> {
  const { resolved, limited } = await roomSettingsAccess(code);
  if (limited) return limited;
  const parsed = roomName.safeParse(name);
  if (!parsed.success) return { error: "A room name is at most 80 characters." };
  const { error } = await db().rpc("update_room_name", {
    p_room_id: resolved.room.id, p_name: parsed.data || DEFAULT_ROOM_NAME,
  });
  if (error) return preparedRoomError(error);
  revalidateRoom(resolved.room.code);
  return { ok: true };
}

export type RoomModerationResult =
  | { ok: true }
  | { error: string; retryAfter?: number; confirmation?: ModerationConfirmation };

/** The confirmation is loaded on demand, not from a paginated question list. */
export async function previewRoomModeration(code: string): Promise<
  { confirmation: ModerationConfirmation } | { error: string; retryAfter?: number }
> {
  const { resolved, limited } = await roomSettingsAccess(code);
  if (limited) return limited;
  const { data, error } = await db().rpc("room_moderation_state", { p_room_id: resolved.room.id });
  if (error) throw error;
  if (!data) notFound();
  return { confirmation: moderationConfirmation.parse(data) };
}

export async function updateRoomModeration(code: string, input: RoomModerationInput): Promise<RoomModerationResult> {
  const { resolved, current, limited } = await roomSettingsAccess(code);
  if (limited) return limited;
  const parsed = roomModerationInput.safeParse(input);
  if (!parsed.success) return { error: "Review the moderation change again before confirming." };
  const { data, error } = await db().rpc("set_room_moderation", {
    p_room_id: resolved.room.id, p_moderated: parsed.data.moderation !== "none",
    p_moderation: parsed.data.moderation,
    p_ai_allowance: parsed.data.moderation === "ai" ? current.entitlements.aiQuestionLimit : undefined,
    p_pending_token: parsed.data.pendingToken,
  });
  if (error) {
    if (error.message.includes("room_not_found")) notFound();
    throw error;
  }
  const result = z.discriminatedUnion("applied", [
    z.object({ applied: z.literal(true) }),
    z.object({ applied: z.literal(false), confirmation: moderationConfirmation }),
  ]).parse(data);
  if (!result.applied) return {
    error: "The waiting questions changed. Review the updated count and confirm again.",
    confirmation: result.confirmation,
  };
  revalidateRoom(resolved.room.code);
  return { ok: true };
}

async function roomSettingsAccess(code: string) {
  await assertSameOrigin();
  const parsed = roomCode.safeParse(code);
  if (!parsed.success) notFound();
  const resolved = await resolveRoom(parsed.data);
  const current = await preparedRoomAccess(resolved);
  const limited = await rateLimit(resolved!.workspace.id, current.caller.userId, "room", 30);
  return { resolved: resolved!, current, limited };
}

export async function deletePreparedRoom(form: FormData): Promise<ActionResult> {
  await assertSameOrigin();
  const resolved = await resolveRoomById(uuid.parse(form.get("roomId")));
  const current = await preparedRoomAccess(resolved);
  const limited = await rateLimit(resolved!.workspace.id, current.caller.userId, "room", 30);
  if (limited) return limited;
  const { error } = await db().rpc("delete_prepared_room", { p_room_id: resolved!.room.id });
  if (error) return preparedRoomError(error);
  revalidateRoom(resolved!.room.code);
  return { ok: true };
}

async function preparedRoomAccess(resolved: Awaited<ReturnType<typeof resolveRoom>>) {
  if (!resolved) notFound();
  const current = await currentWorkspace();
  try {
    requireWorkspaceAccess(resolved.workspace, current?.caller ?? null, "room:manage");
  } catch (error) {
    if (error instanceof NotAllowed) notFound();
    throw error;
  }
  return current!;
}

function preparedRoomError(error: { message: string }): ActionResult {
  if (error.message.includes("room_not_found")) notFound();
  if (error.message.includes("room_not_prepared")) {
    return { error: "This room is no longer prepared. Refresh to see its current state." };
  }
  throw error;
}

/* ── surveys: the room owns every lifecycle and reveal operation ─────────── */

async function surveyAccess(code: string) {
  const parsed = roomCode.safeParse(code);
  if (!parsed.success) notFound();
  const resolved = await resolveRoom(parsed.data);
  if (!resolved) notFound();
  const current = await currentWorkspace();
  try {
    requireWorkspaceAccess(resolved.workspace, current?.caller ?? null, "survey:manage");
  } catch (error) {
    if (error instanceof NotAllowed) notFound();
    throw error;
  }
  await assertSameOrigin();
  // B5: neither missing rooms nor another workspace's callers consume a bucket.
  const limited = await rateLimit(resolved.workspace.id, current!.caller.userId, "surveys", 60);
  return { resolved, limited };
}

function surveyIdOr404(value: string): string {
  const parsed = uuid.safeParse(value);
  if (!parsed.success) notFound();
  return parsed.data;
}

function surveyError(error: { message: string; code?: string }): ActionResult {
  const message = surveyErrorMessage(error);
  if (message === "not_found") notFound();
  if (message) return { error: message };
  throw error;
}

export async function createSurvey(code: string, input: SurveyInput, requestId: string): Promise<ActionResult> {
  const { resolved, limited } = await surveyAccess(code);
  if (limited) return limited;
  const parsed = surveyInput.safeParse(input);
  if (!parsed.success) return { error: INVALID_SURVEY };
  const request = uuid.safeParse(requestId);
  if (!request.success) return { error: "Refresh the page and try creating the survey again." };
  const { error } = await db().rpc("create_survey", {
    p_room_id: resolved.room.id, ...surveyWriteArgs(parsed.data), p_request_id: request.data,
  });
  // A11: the RPC owns replay; draft edits never trigger a field comparison here.
  if (error) return surveyError(error);
  revalidateRoom(resolved.room.code);
  return { ok: true };
}

export async function updateSurvey(code: string, surveyId: string, input: SurveyInput): Promise<ActionResult> {
  const { resolved, limited } = await surveyAccess(code);
  if (limited) return limited;
  const parsed = surveyInput.safeParse(input);
  if (!parsed.success) return { error: INVALID_SURVEY };
  const { error } = await db().rpc("update_survey", {
    p_room_id: resolved.room.id, p_survey_id: surveyIdOr404(surveyId),
    ...surveyWriteArgs(parsed.data),
  });
  if (error) return surveyError(error);
  revalidateRoom(resolved.room.code);
  return { ok: true };
}

export async function setSurveyResultsPublic(code: string, surveyId: string, resultsPublic: boolean): Promise<ActionResult> {
  const { resolved, limited } = await surveyAccess(code);
  if (limited) return limited;
  const parsed = z.boolean().safeParse(resultsPublic);
  if (!parsed.success) return { error: "Choose whether participants see results." };
  const { error } = await db().rpc("set_survey_results_public", {
    p_room_id: resolved.room.id, p_survey_id: surveyIdOr404(surveyId), p_public: parsed.data,
  });
  if (error) return surveyError(error);
  revalidateRoom(resolved.room.code);
  return { ok: true };
}

export async function hideSurveyText(code: string, surveyId: string, participantId: string): Promise<ActionResult> {
  const { resolved, limited } = await surveyAccess(code);
  if (limited) return limited;
  const { error } = await db().rpc("hide_survey_text", {
    p_room_id: resolved.room.id, p_survey_id: surveyIdOr404(surveyId), p_participant_id: surveyIdOr404(participantId),
  });
  if (error) return surveyError(error);
  revalidateRoom(resolved.room.code);
  return { ok: true };
}

async function changeSurvey(code: string, surveyId: string, operation: "launch_survey" | "close_survey" | "delete_survey"): Promise<ActionResult> {
  const { resolved, limited } = await surveyAccess(code);
  if (limited) return limited;
  const { error } = await db().rpc(operation, {
    p_room_id: resolved.room.id, p_survey_id: surveyIdOr404(surveyId),
  });
  if (error) return surveyError(error);
  revalidateRoom(resolved.room.code);
  return { ok: true };
}

export async function launchSurvey(code: string, surveyId: string): Promise<ActionResult> {
  return changeSurvey(code, surveyId, "launch_survey");
}
export async function closeSurvey(code: string, surveyId: string): Promise<ActionResult> {
  return changeSurvey(code, surveyId, "close_survey");
}
export async function deleteSurvey(code: string, surveyId: string): Promise<ActionResult> {
  return changeSurvey(code, surveyId, "delete_survey");
}

export async function closeRoom(form: FormData): Promise<ActionResult> {
  await assertSameOrigin();

  const roomId = uuid.parse(form.get("roomId"));
  const resolved = await resolveRoomById(roomId);
  if (!resolved) redirect("/rooms");

  const current = await currentWorkspace();
  requireWorkspaceAccess(resolved.workspace, current?.caller ?? null, "room:manage");
  const limited = await rateLimit(resolved.workspace.id, current!.caller.userId, "room", 30);
  if (limited) return limited;

  const { data, error } = await db().rpc("close_room", {
    p_room_id: resolved.room.id, p_recipient_hash: recipientHash(current!.caller.userId),
  });
  if (error) {
    if (error.message.includes("room_not_open")) return { error: "This room hasn’t opened yet." };
    throw error;
  }
  // Closure succeeds independently of the transport. Its durable receipt lets
  // the same host retry and the closed-room screen reports delivery truthfully.
  if (data?.recipient_hash === recipientHash(current!.caller.userId)) {
    await deliverCloseEmail(data, current!.caller.userId, resolved.workspace.id, resolved.room.code);
  }
  revalidateRoom(resolved.room.code);
  return { ok: true };
}

/** Closing stops participation and nothing else (revised
 *  `2026-08-27`): the questions stay, the link stays, and this is the door
 *  back. Reopening counts against the same allowance as opening, so a
 *  workspace at its limit is refused here too. */
export async function reopenRoom(_prev: OpenRoomState, form: FormData): Promise<OpenRoomState> {
  await assertSameOrigin();

  const roomId = uuid.parse(form.get("roomId"));
  const resolved = await resolveRoomById(roomId);
  if (!resolved) redirect("/rooms");

  const current = await currentWorkspace();
  if (!current) redirect("/sign-in");
  requireWorkspaceAccess(resolved.workspace, current.caller, "room:manage");
  const limited = await rateLimit(resolved.workspace.id, current.caller.userId, "room", 30);
  if (limited) return limited;

  const { error } = await db().rpc("reopen_room", {
    p_room_id: resolved.room.id,
    p_open_limit: current.entitlements.openRoomLimit,
    p_branding: current.entitlements.branding,
    p_participant_cap: current.entitlements.participantCap,
  });

  if (error) {
    if (error.message.includes("room_limit_reached")) {
      return { error: atLimit(current.entitlements.openRoomLimit) };
    }
    if (error.message.includes("room_not_closed")) return {};
    throw error;
  }

  revalidateRoom(resolved.room.code);
  return {};
}

/** An optional note an admin sets from the prepared console.
 *  Multiple lines, plain text — the same
 *  "text stays text" rule as a question. A moderator does not hold
 *  `room:manage`, so this is the same permission `closeRoom` checks: nothing
 *  a moderator may open, close or rename, they may not describe either. */
export async function updateRoomDescription(code: string, description: string): Promise<ActionResult> {
  await assertSameOrigin();

  const resolved = await resolveRoom(roomCode.parse(code));
  if (!resolved) return { error: NO_ROOM };

  const current = await currentWorkspace();
  if (!current) redirect("/sign-in");
  requireWorkspaceAccess(resolved.workspace, current.caller, "room:manage");
  const limited = await rateLimit(resolved.workspace.id, current.caller.userId, "room", 30);
  if (limited) return limited;

  const parsed = roomDescription.safeParse(description);
  if (!parsed.success) return { error: "A description is at most 2000 characters." };

  const { error } = await db()
    .from("rooms")
    .update({ description: parsed.data })
    .eq("id", resolved.room.id);
  if (error) throw error;

  revalidateRoom(resolved.room.code);
  return { ok: true };
}

/* ── moderation ─────────────────────────────────────────────────────────── */

/** The three moderation transitions. Each one resolves the room
 *  from its code, finds the workspace that owns it and checks
 *  `question:moderate` there — so a moderator of one organization holds nothing
 *  in another, whatever question id they send. */
export async function approveQuestion(code: string, questionId: string): Promise<ActionResult> {
  return moderate(code, questionId, ["pending", "hidden"], "approved");
}

/** A person's rejection is hidden everywhere. AI rejection is the narrow
 * recovery exception: its asker gets a receipt and moderators may approve it. */
export async function rejectQuestion(code: string, questionId: string): Promise<ActionResult> {
  return moderate(code, questionId, ["pending"], "hidden");
}

/** An approved question can go back to the queue — the moderator who let one
 *  through too quickly does not have to reject it to take it off the screen. */
export async function unapproveQuestion(code: string, questionId: string): Promise<ActionResult> {
  return moderate(code, questionId, ["approved"], "pending");
}

async function moderate(
  code: string,
  questionId: string,
  from: string[],
  to: string,
): Promise<ActionResult> {
  await assertSameOrigin();

  const resolved = await resolveRoom(roomCode.parse(code));
  if (!resolved) return { error: NO_ROOM };

  const current = await currentWorkspace();
  requireWorkspaceAccess(resolved.workspace, current?.caller ?? null, "question:moderate");
  const limited = await rateLimit(resolved.workspace.id, current!.caller.userId, "moderate", 120);
  if (limited) return limited;

  const { error } = await db().rpc("set_question_status", {
    p_question_id: uuid.parse(questionId),
    p_room_id: resolved.room.id,
    p_from: from,
    p_to: to,
  });

  if (error) {
    // Someone else moderated it first, or it is not in this room.
    if (error.message.includes("question_not_moderatable")) {
      return { error: "That question has already moved on." };
    }
    throw error;
  }

  revalidateRoom(resolved.room.code);
  return { ok: true };
}

/** Ban an anonymous participant from every room this workspace owns, and take
 *  their questions down with them — a ban that left them on the projector
 *  would be a ban in name only. Both happen in one transaction. */
export async function banParticipant(code: string, participantId: string): Promise<ActionResult> {
  await assertSameOrigin();

  const resolved = await resolveRoom(roomCode.parse(code));
  if (!resolved) return { error: NO_ROOM };

  const current = await currentWorkspace();
  if (!current) redirect("/sign-in");
  requireWorkspaceAccess(resolved.workspace, current.caller, "participant:ban");
  const limited = await rateLimit(resolved.workspace.id, current.caller.userId, "ban", 20);
  if (limited) return limited;

  const { data, error } = await db().rpc("ban_participant", {
    p_room_id: resolved.room.id,
    p_participant_id: uuid.parse(participantId),
    p_banned_by: current.caller.userId,
  });

  if (error) {
    if (error.message.includes("participant_not_found")) {
      return { error: "That person has already left the room." };
    }
    throw error;
  }

  if (!data || Number.isNaN(Date.parse(data))) throw new Error("invalid_ban_expiry");
  revalidateRoom(resolved.room.code);
  return { ok: true, bannedUntil: new Date(data).toISOString() };
}

/* ── the anonymous public ───────────────────────────────────────────────── */

export async function answerWordCloud(code: string, surveyId: string, text: string): Promise<AnswerResult> {
  await assertSameOrigin();
  const codeParsed = roomCode.safeParse(code);
  if (!codeParsed.success) notFound();
  const resolved = await resolveRoom(codeParsed.data);
  if (!resolved) notFound();
  if (resolved.room.status !== "open") return { error: resolved.room.status === "prepared" ? PREPARED : "This survey has closed." };
  const parsed = wordCloudAnswer.safeParse({ surveyId, text });
  if (!parsed.success) return { error: "Use 1–40 characters for your response." };
  const visitor = await joinOrRefuse(resolved.room.id);
  if ("error" in visitor) return { error: visitor.error === CLOSED ? "This survey has closed." : visitor.error };
  const limited = await rateLimit(resolved.workspace.id, visitor.tokenHash, "answer", 30);
  if (limited) return limited;
  // The admitted participant binds this answer to the URL's room inside SQL.
  const { error } = await db().rpc("answer_word_cloud", {
    p_survey_id: parsed.data.surveyId, p_participant_id: visitor.id, p_text: parsed.data.text,
  });
  if (error) {
    if (error.code === "PT404") notFound();
    if (error.message.includes("participant_banned")) return { error: bannedRefusal(error.message) };
    if (error.message.includes("room_not_open") || error.message.includes("survey_not_live")) return { error: "This survey has closed." };
    if (error.message.includes("already_answered")) return { error: "You already answered this one." };
    if (error.message.includes("invalid_survey")) return { error: "Use 1–40 characters for a live word cloud." };
    throw error;
  }
  revalidateRoom(resolved.room.code);
  // A cloud's approved words are public while it is live, so its
  // author's own word is on the screen the moment the write lands rather than
  // one poll later — and a word that moderation withheld is absent here for the
  // same reason it is absent there.
  return { ok: true, survey: await answeredSurvey(resolved.room.code, parsed.data.surveyId) };
}

export async function answerSurvey(code: string, surveyId: string, optionIds: string[]): Promise<AnswerResult> {
  await assertSameOrigin();
  const codeParsed = roomCode.safeParse(code);
  if (!codeParsed.success) notFound();
  const resolved = await resolveRoom(codeParsed.data);
  if (!resolved) notFound();
  if (resolved.room.status !== "open") return { error: resolved.room.status === "prepared" ? PREPARED : "This survey has closed." };
  const parsed = surveyAnswer.safeParse({ surveyId, optionIds });
  if (!parsed.success) return { error: "Choose valid survey options before answering." };
  const visitor = await joinOrRefuse(resolved.room.id);
  if ("error" in visitor) return { error: visitor.error === CLOSED ? "This survey has closed." : visitor.error };
  const limited = await rateLimit(resolved.workspace.id, visitor.tokenHash, "answer", 30);
  if (limited) return limited;
  // The applied RPC has no p_room_id: requireVisitor admitted this participant
  // to the URL's room. SQL derives the survey's room and refuses a participant
  // from any other room with PT404 under token → room → survey locks. A separate
  // unlocked survey lookup would not add authority or close a race here.
  const { error } = await db().rpc("answer_survey", {
    p_survey_id: parsed.data.surveyId, p_participant_id: visitor.id, p_option_ids: parsed.data.optionIds,
  });
  if (error) {
    if (error.code === "PT404") notFound();
    if (error.message.includes("participant_banned")) return { error: bannedRefusal(error.message) };
    if (error.message.includes("room_not_open") || error.message.includes("survey_not_live")) return { error: "This survey has closed." };
    if (error.message.includes("already_answered")) return { error: "You already answered this one." };
    if (error.message.includes("invalid_survey_answer")) return { error: "Choose one option for a single-choice survey, or at least one for multiple choice." };
    throw error;
  }
  revalidateRoom(resolved.room.code);
  // B4 still holds: results, participant IDs and choice rows arrive only via
  // their own reads. `answeredSurvey` *is* one of those reads — the public
  // snapshot under this visitor's token hash — not a handful of columns lifted
  // out of the write above.
  return { ok: true, survey: await answeredSurvey(resolved.room.code, parsed.data.surveyId) };
}

export async function askQuestion(code: string, text: string, requestId: string): Promise<ActionResult> {
  await assertSameOrigin();

  const resolved = await resolveRoom(roomCode.parse(code));
  if (!resolved) return { error: NO_ROOM };
  if (resolved.room.status !== "open") return { error: resolved.room.status === "prepared" ? PREPARED : CLOSED };

  const parsed = questionBody.safeParse(text);
  if (!parsed.success) return { error: "A question is between 1 and 300 characters." };

  const visitor = await joinOrRefuse(resolved.room.id);
  if ("error" in visitor) return visitor;
  const limited = await rateLimit(resolved.workspace.id, visitor.tokenHash, "ask", 12);
  if (limited) return limited;

  // The question and the asker's automatic upvote land in one transaction. In
  // a moderated room it lands `pending`, and the phone is told so.
  const { data, error } = await db().rpc("ask_question", {
    p_room_id: resolved.room.id,
    p_participant_id: visitor.id,
    p_body: parsed.data,
    p_request_id: uuid.parse(requestId),
    p_ai_allowance: resolved.room.moderation === "ai" ? resolved.room.ai_question_allowance ?? undefined : undefined,
  });
  if (error) {
    if (error.message.includes("participant_banned")) return { error: bannedRefusal(error.message) };
    if (error.message.includes("room_not_open")) return { error: CLOSED };
    if (error.message.includes("request_conflict")) return { error: "This retry differs from the original question. Edit it and try again." };
    if (error.message.includes("question_not_in_room")) return { error: CLOSED };
    throw error;
  }

  let status = data?.status;
  if (data?.moderation_source === "ai" && !data.ai_decided_at) {
    /* The description is background, not a test the question has to pass
       (`moderation-ai.ts`), so sending all 2,000 characters of it buys nothing
       and is paid for on every single question — measured `2026-09-21` at 468
       input tokens per call before any description at all. One paragraph is
       enough context to read a question in, and the cut is at a word boundary
       so the model never sees half a word as the room's subject.

       A word the model is measured to miss skips it and waits for a person,
       exactly as an unavailable classifier does — held, never hidden, because
       a list cannot tell a slur from someone quoting one
       (`src/lib/moderation-blocklist.ts`). */
    const result = hasBlocklistedWord(parsed.data) ? null : await moderationClassifier().classify({
      room: resolved.room.name,
      description: moderationContext(resolved.room.description),
      question: parsed.data,
    });
    if (!result || result.kind === "unavailable") {
      const released = await db().rpc("release_ai_moderation", {
        p_room_id: resolved.room.id, p_question_id: data.id,
      });
      if (released.error) throw released.error;
      status = released.data.status;
    } else {
      const decided = await db().rpc("complete_ai_moderation", {
        p_room_id: resolved.room.id, p_question_id: data.id,
        p_status: moderationStatus(result),
        ...(result.kind === "answered" ? { p_model: result.model, p_probability: result.probability } : {}),
      });
      if (decided.error) throw decided.error;
      status = decided.data.status;
    }
  }

  revalidatePath(`/r/${resolved.room.code}`);
  return { ok: true, pending: status === "pending" };
}

export async function setVote(code: string, questionId: string, voted: boolean): Promise<ActionResult> {
  await assertSameOrigin();

  const resolved = await resolveRoom(roomCode.parse(code));
  if (!resolved) return { error: NO_ROOM };
  if (resolved.room.status !== "open") return { error: resolved.room.status === "prepared" ? PREPARED : CLOSED };

  const visitor = await joinOrRefuse(resolved.room.id);
  if ("error" in visitor) return visitor;
  const limited = await rateLimit(resolved.workspace.id, visitor.tokenHash, "vote", 120);
  if (limited) return limited;

  const { data, error } = await db().rpc("set_vote", {
    p_voted: z.boolean().parse(voted),
    p_question_id: uuid.parse(questionId),
    p_participant_id: visitor.id,
  });

  if (error) {
    // A question in another room — or one being held back by a moderator — is
    // not this visitor's to vote on, and looks to them exactly like one that is
    // not there.
    if (error.message.includes("participant_banned")) return { error: bannedRefusal(error.message) };
    if (error.message.includes("room_not_open")) return { error: CLOSED };
    if (error.message.includes("question_not_in_room")) return { error: "That question is no longer accepting votes." };
    throw error;
  }

  revalidatePath(`/r/${resolved.room.code}`);
  const state = data?.[0];
  return { ok: true, votes: state?.votes ?? 0, voted: state?.voted ?? false };
}

export async function setDisplayName(code: string, name: string): Promise<ActionResult> {
  await assertSameOrigin();

  const resolved = await resolveRoom(roomCode.parse(code));
  if (!resolved) return { error: NO_ROOM };
  if (resolved.room.status !== "open") return { error: resolved.room.status === "prepared" ? PREPARED : CLOSED };

  const clearing = typeof name === "string" && name.trim() === "";
  if (!clearing) {
    // Read the workspace-wide block before validation, admission, rate spend or
    // a vendor call. A block created concurrently is checked again by the set
    // RPC under the shared workspace/token lock.
    const tokenHash = await visitorTokenHash();
    if (tokenHash) {
      const blocked = await db().rpc("participant_name_block_expiry", {
        p_workspace_id: resolved.workspace.id, p_token_hash: tokenHash,
      });
      if (blocked.error) throw blocked.error;
      if (blocked.data) return {
        error: nameModerationBlockedMessage(blocked.data), nameBlockedUntil: blocked.data,
      };
    }
  }

  const parsed = displayName.safeParse(name);
  if (!parsed.success) return { error: "A display name is at most 24 characters." };

  const visitor = await joinOrRefuse(resolved.room.id);
  if ("error" in visitor) return visitor;
  const limited = await rateLimit(resolved.workspace.id, visitor.tokenHash, "name", 10);
  if (limited) return limited;

  if (parsed.data !== null) {
    // The classifier's known misses, deterministically and before any vendor
    // call. A hit is refused, never sanctioned: a list cannot tell a slur from
    // a surname that contains it, so its cost must be a retype, not a block.
    if (hasBlocklistedWord(parsed.data)) return { error: NAME_MODERATION_REFUSAL };
    const result = await moderationClassifier().classifyName({ name: parsed.data });
    const outcome = nameModerationOutcome(result);
    if (outcome === "refuse") return { error: NAME_MODERATION_REFUSAL };
    if (outcome === "sanction" && result.kind === "answered") {
      const sanctioned = await db().rpc("sanction_participant_name", {
        p_room_id: resolved.room.id, p_participant_id: visitor.id, p_model: result.model,
      });
      if (sanctioned.error) {
        if (sanctioned.error.message.includes("room_not_open")) return { error: CLOSED };
        throw sanctioned.error;
      }
      revalidatePath(`/r/${resolved.room.code}`);
      return { error: NAME_MODERATION_SANCTION, nameBlockedUntil: sanctioned.data };
    }
  }

  const { error } = await db().rpc("set_participant_name", {
    p_room_id: resolved.room.id, p_participant_id: visitor.id, p_name: parsed.data ?? "",
  });
  if (error) {
    // A ban or a close can land between admission and this write, exactly as
    // it can for asking and voting. Say the same thing those say, rather than
    // letting a refusal surface as "couldn't confirm that change".
    if (error.message.includes("participant_banned")) return { error: bannedRefusal(error.message) };
    if (error.message.includes("participant_name_blocked")) {
      const expiresAt = nameBlockExpiry(error.message);
      return { error: nameModerationBlockedMessage(expiresAt), ...(expiresAt ? { nameBlockedUntil: expiresAt } : {}) };
    }
    if (error.message.includes("room_not_open")) return { error: CLOSED };
    throw error;
  }

  revalidatePath(`/r/${resolved.room.code}`);
  return { ok: true };
}

function nameBlockExpiry(message: string): string | null {
  const marker = "participant_name_blocked:";
  const at = message.indexOf(marker);
  if (at < 0) return null;
  const value = message.slice(at + marker.length).trim();
  return Number.isNaN(Date.parse(value)) ? null : new Date(value).toISOString();
}

/* ── plumbing ───────────────────────────────────────────────────────────── */

async function joinOrRefuse(roomId: string): Promise<Visitor | { error: string }> {
  try {
    return await requireVisitor(roomId);
  } catch (cause) {
    if (cause instanceof CookiesRequired) return { error: "Allow cookies for this site to keep your question yours and count your vote once." };
    if (cause instanceof ParticipantBanned) return { error: participantBanMessage(cause.expiresAt) };
    if (cause instanceof RoomFull) {
      return { error: "This room is full — it has reached the number of people the plan allows." };
    }
    if (cause instanceof RoomNotOpen) return { error: CLOSED };
    throw cause;
  }
}

function revalidateRoom(code: string): void {
  revalidatePath("/rooms");
  revalidatePath(`/rooms/${code}`);
  revalidatePath(`/r/${code}`);
  revalidatePath(`/r/${code}/projector`);
}

function atLimit(limit: number): string {
  return limit === 1
    ? "You already have a room open — close it first. Free is one room at a time."
    : `You have ${limit} rooms open, which is all your plan allows. Close one first.`;
}

export async function markAnswered(code: string, questionId: string): Promise<ActionResult> {
  return moderate(code, questionId, ["approved"], "answered");
}
export async function saveQuestionAnswer(
  code: string,
  questionId: string,
  answer: string,
  markAnswered = false,
): Promise<ActionResult> {
  await assertSameOrigin();
  const resolved = await resolveRoom(roomCode.parse(code));
  if (!resolved) return { error: NO_ROOM };
  const current = await currentWorkspace();
  requireWorkspaceAccess(resolved.workspace, current?.caller ?? null, "question:moderate");
  const limited = await rateLimit(resolved.workspace.id, current!.caller.userId, "moderate", 120);
  if (limited) return limited;
  const parsed = questionAnswer.safeParse(answer);
  if (!parsed.success) return { error: "A comment is at most 1000 characters." };
  const { error } = await db().rpc("save_question_answer", {
    p_room_id: resolved.room.id,
    p_question_id: uuid.parse(questionId),
    p_answer: parsed.data,
    p_mark_answered: z.boolean().parse(markAnswered),
  });
  if (error) {
    if (error.message.includes("question_not_commentable")) return { error: "Approve the question before commenting." };
    if (error.message.includes("question_not_moderatable")) return { error: "That question is no longer available." };
    throw error;
  }
  revalidateRoom(resolved.room.code);
  return { ok: true };
}
export async function markUnanswered(code: string, questionId: string): Promise<ActionResult> {
  return moderate(code, questionId, ["answered"], "approved");
}
export async function setPinned(code: string, questionId: string, pinned: boolean): Promise<ActionResult> {
  await assertSameOrigin();
  const resolved = await resolveRoom(roomCode.parse(code));
  if (!resolved) return { error: NO_ROOM };
  const current = await currentWorkspace();
  requireWorkspaceAccess(resolved.workspace, current?.caller ?? null, "question:moderate");
  const limited = await rateLimit(resolved.workspace.id, current!.caller.userId, "moderate", 120);
  if (limited) return limited;
  const { error } = await db().rpc("set_question_pinned", {
    p_room_id: resolved.room.id, p_question_id: uuid.parse(questionId), p_pinned: z.boolean().parse(pinned),
  });
  if (error) {
    if (error.message.includes("question_not_moderatable")) return { error: "Only an approved question can be pinned." };
    throw error;
  }
  revalidateRoom(resolved.room.code);
  return { ok: true };
}
