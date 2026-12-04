import "server-only";
import { z } from "zod";
import { randomUUID } from "node:crypto";
import { ApiError, apiCode, apiPageInput, decodeApiCursor, encodeApiCursor, apiCreateRoomInput, apiCreateSurveyInput, apiSurveyInput,
  apiCloseSurveyInput, apiModerateQuestionInput, apiAnswerQuestionInput, apiOpenRoomInput } from "./api-contract";
import { requireApiWrite, type ApiPrincipal } from "./api-tokens";
import { db } from "./db";
import { parseCursor } from "./feed";
import { memberSurvey } from "./surveys";
import { MAX_PREPARED_ROOMS, MAX_SURVEYS_PER_ROOM } from "./limits";
import { apiEntitlements } from "./api-entitlements";
import { env } from "./env";
import { newRoomCode } from "./room-code";
import { surveyWriteArgs } from "./validation";

const ROOM = "id,code,name,status,description,created_at,opened_at,closed_at";
const roomCursor = z.object({ kind: z.literal("rooms"), workspace: z.uuid(), created_at: z.iso.datetime({ offset: true }), id: z.uuid() });
const questionCursor = z.object({ kind: z.literal("questions"), room: z.uuid(), sort: z.enum(["top", "recent", "faq"]), after: z.string().max(500) });
const feedRow = z.object({
  id: z.uuid(), body: z.string(), status: z.enum(["pending", "approved", "answered"]),
  pinned: z.boolean(), vote_count: z.number().int().nonnegative(),
  answer_body: z.string().nullable(), answered_at: z.string().nullable(),
  created_at: z.string(), display_name: z.string().nullable(), cursor: z.record(z.string(), z.unknown()),
});

async function roomDtos(rows: { id: string; code: string; name: string; status: string; description: string | null;
  created_at: string; opened_at: string | null; closed_at: string | null }[]) {
  if (!rows.length) return [];
  const { data, error } = await db().from("room_stats")
    .select("room_id,question_count,waiting_count,answered_count,joined_total,here_now").in("room_id", rows.map(row => row.id));
  if (error) throw error;
  return rows.map(row => {
    const stats = data.find(stats => stats.room_id === row.id);
    return { code: row.code, name: row.name, status: row.status, description: row.description,
      created_at: row.created_at, opened_at: row.opened_at, closed_at: row.closed_at,
      counts: { questions: stats?.question_count ?? 0, pending: stats?.waiting_count ?? 0,
        answered: stats?.answered_count ?? 0, participants: stats?.joined_total ?? 0, active: stats?.here_now ?? 0 } };
  });
}

/** Scope the resolution itself; foreign and nonexistent codes share one refusal. */
async function resolveApiRoom(principal: ApiPrincipal, code: string) {
  const parsed = apiCode.safeParse(code);
  if (!parsed.success) throw new ApiError(404, "not_found", "Not found.");
  const { data, error } = await db().from("rooms").select(ROOM)
    .eq("workspace_id", principal.workspaceId).eq("code", parsed.data.toUpperCase()).maybeSingle();
  if (error) throw error;
  if (!data) throw new ApiError(404, "not_found", "Not found.");
  return data;
}

export async function apiRooms(principal: ApiPrincipal, input: unknown) {
  const options = apiPageInput.parse(input);
  const cursor = decodeApiCursor(options.cursor, roomCursor);
  if (cursor && cursor.workspace !== principal.workspaceId) throw new ApiError(400, "invalid_cursor", "The cursor is invalid for this request.");
  let query = db().from("rooms").select(ROOM).eq("workspace_id", principal.workspaceId)
    .order("created_at", { ascending: false }).order("id", { ascending: false }).limit(options.limit + 1);
  // Only validated ISO instants and UUIDs may enter PostgREST's filter grammar.
  if (cursor) query = query.or(`created_at.lt.${cursor.created_at},and(created_at.eq.${cursor.created_at},id.lt.${cursor.id})`);
  const { data, error } = await query;
  if (error) throw error;
  const page = data.slice(0, options.limit);
  const last = page.at(-1);
  return { rooms: await roomDtos(page), next_cursor: data.length > options.limit && last
    ? encodeApiCursor({ kind: "rooms", workspace: principal.workspaceId, created_at: last.created_at, id: last.id }) : null };
}

export async function apiRoomQa(principal: ApiPrincipal, code: string, input: unknown, faq = false) {
  const options = apiPageInput.extend({ sort: z.enum(["top", "recent"]).default("top") }).parse(input);
  const room = await resolveApiRoom(principal, code);
  const sort = faq ? "faq" : options.sort;
  const cursor = decodeApiCursor(options.cursor, questionCursor);
  const after = cursor ? parseCursor(cursor.after) : null;
  if (cursor && (cursor.room !== room.id || cursor.sort !== sort || !after)) {
    throw new ApiError(400, "invalid_cursor", "The cursor is invalid for this request.");
  }
  const { data, error } = await db().rpc("question_feed", {
    p_room_id: room.id, p_moderator: true, p_sort: sort, p_limit: options.limit,
    p_after: after ?? undefined,
    // Omitting p_view deliberately selects all non-hidden moderator rows.
  });
  if (error) throw error;
  const rows = z.array(feedRow).parse(data);
  const page = rows.slice(0, options.limit);
  return { room: (await roomDtos([room]))[0], questions: page.map(row => ({
    id: row.id, body: row.body, status: row.status, pinned: row.pinned, votes: row.vote_count,
    answer: row.answer_body, answered_at: row.answered_at, created_at: row.created_at, display_name: row.display_name,
  })), next_cursor: rows.length > options.limit ? encodeApiCursor({ kind: "questions", room: room.id, sort,
    after: JSON.stringify(page[page.length - 1].cursor) }) : null };
}

export type ApiQaPage = Awaited<ReturnType<typeof apiRoomQa>>;

export async function apiSurveyResults(principal: ApiPrincipal, code: string) {
  const room = await resolveApiRoom(principal, code);
  const { data, error } = await db().rpc("room_report", { p_room_id: room.id });
  if (error) throw error;
  const surveys = z.object({ surveys: z.array(memberSurvey).max(MAX_SURVEYS_PER_ROOM) }).parse(data).surveys;
  return { room: (await roomDtos([room]))[0], surveys: surveys.map(survey => ({
    id: survey.id, kind: survey.kind, question: survey.question, status: survey.status,
    position: survey.position, mode: survey.mode, results_public: survey.resultsPublic,
    // Draft choices are editable, and have no results to report.
    respondents: survey.status === "draft" ? null : survey.respondents,
    options: survey.options.map(option => ({ id: option.id, label: option.label, position: option.position,
      ...(survey.kind === "rating" && "score" in option ? { score: option.score } : {}),
      count: survey.status === "draft" ? null : option.count })),
    ...(survey.kind === "choice" && survey.status === "closed" ? { correct_option_id: survey.correctOptionId } : {}),
    ...(survey.kind === "rating" ? { average: survey.status === "draft" ? null : survey.average,
      min_label: survey.ratingMinLabel, max_label: survey.ratingMaxLabel } : {}),
    ...(survey.kind === "word_cloud" ? { words: survey.words.map(word => ({ word: word.word, count: word.count })) } : {}),
    // Never serialize submissions, participant IDs, or a live/draft quiz key.
  })) };
}

function roomLinks(code: string) {
  return { join_url: new URL(`/r/${code}`, env().APP_URL).href,
    projector_url: new URL(`/r/${code}/projector`, env().APP_URL).href,
    host_url: new URL(`/rooms/${code}`, env().APP_URL).href };
}

async function organization(principal: ApiPrincipal) {
  requireApiWrite(principal);
  const { data, error } = await db().from("workspaces").select("clerk_org_id")
    .eq("id", principal.workspaceId).eq("kind", "organization").maybeSingle();
  if (error) throw error;
  if (!data?.clerk_org_id) throw new ApiError(404, "not_found", "Not found.");
  return data.clerk_org_id;
}

function writeError(error: { message: string }): never {
  for (const code of ["prepared_room_limit_reached", "room_limit_reached", "survey_limit_reached", "request_conflict", "room_not_open", "survey_not_draft",
    "survey_not_live", "question_not_moderatable", "question_not_commentable"]) {
    if (error.message === code) throw new ApiError(409, code, {
      prepared_room_limit_reached: "The organization has reached its prepared-room limit.",
      room_limit_reached: "The organization has reached its open-room limit. Close a room first.",
      survey_limit_reached: "This room already has 50 surveys.",
      request_conflict: "This request_id was already used for a different room creation.",
      room_not_open: "This room is not open.", survey_not_draft: "This survey is no longer a draft.",
      survey_not_live: "Only a live survey can be closed.",
      question_not_moderatable: "That question has already moved on.",
      question_not_commentable: "Approve the question before answering it.",
    }[code]!);
  }
  if (["room_not_found", "workspace_not_found", "survey_not_found", "question_not_found"].includes(error.message)) throw new ApiError(404, "not_found", "Not found.");
  throw error;
}

export async function apiCreateRoom(principal: ApiPrincipal, input: unknown) {
  const orgId = await organization(principal);
  const args = apiCreateRoomInput.parse(input);
  const allowance = await apiEntitlements(orgId);
  const requestId = args.request_id ?? randomUUID();
  for (let attempt = 0; attempt < 5; attempt++) {
    const { data, error } = await db().rpc("api_create_room", {
      p_workspace_id: principal.workspaceId, p_code: newRoomCode(), p_name: args.name,
      p_description: args.description ?? undefined, p_moderation: args.moderation === "human" ? "manual" : args.moderation,
      p_open: args.open, p_request_id: requestId, p_open_limit: allowance.openRoomLimit,
      p_prepared_limit: MAX_PREPARED_ROOMS, p_participant_cap: allowance.participantCap,
      p_branding: allowance.branding, p_ai_allowance: allowance.aiQuestionLimit,
    });
    if (!error) return { room: (await roomDtos([data]))[0], ...roomLinks(data.code), request_id: requestId };
    if (error.code === "23505" && error.message.includes("rooms_code_key")) continue;
    writeError(error);
  }
  throw new ApiError(500, "internal_error", "The request could not be completed.");
}

export async function apiCreateSurvey(principal: ApiPrincipal, code: string, input: unknown) {
  await organization(principal);
  const room = await resolveApiRoom(principal, code);
  const args = apiCreateSurveyInput.parse(input);
  const draft = apiSurveyInput(args);
  const requestId = args.request_id ?? randomUUID();
  const { data, error } = await db().rpc("api_create_survey", {
    p_workspace_id: principal.workspaceId, p_room_id: room.id, ...surveyWriteArgs(draft),
    p_request_id: requestId, p_launch: args.launch,
  });
  if (error) writeError(error);
  const results = await apiSurveyResults(principal, room.code);
  const survey = results.surveys.find(survey => survey.id === data.id);
  if (!survey) throw new ApiError(404, "not_found", "Not found.");
  return { room: results.room, survey,
    ...roomLinks(room.code), request_id: requestId };
}

export async function apiCloseRoom(principal: ApiPrincipal, code: string) {
  await organization(principal);
  const room = await resolveApiRoom(principal, code);
  // NULL means no member recipient and therefore no email receipt/delivery.
  const { error } = await db().rpc("close_room", { p_room_id: room.id, p_recipient_hash: null });
  if (error) writeError(error);
  const current = await resolveApiRoom(principal, room.code);
  return { room: (await roomDtos([current]))[0], ...roomLinks(current.code) };
}

function resourceId(value: string) {
  const parsed = z.uuid().safeParse(value);
  if (!parsed.success) throw new ApiError(404, "not_found", "Not found.");
  return parsed.data;
}

export async function apiCloseSurvey(principal: ApiPrincipal, code: string, surveyId: string, input: unknown) {
  await organization(principal);
  const room = await resolveApiRoom(principal, code);
  const args = apiCloseSurveyInput.parse(input);
  const { data, error } = await db().rpc("api_close_survey", {
    p_workspace_id: principal.workspaceId, p_room_id: room.id, p_survey_id: resourceId(surveyId),
    p_public: args.show_results,
  });
  if (error) writeError(error);
  const results = await apiSurveyResults(principal, room.code);
  const survey = results.surveys.find(survey => survey.id === data.id);
  if (!survey) throw new ApiError(404, "not_found", "Not found.");
  return { room: results.room, survey, ...roomLinks(room.code) };
}

export async function apiModerateQuestion(principal: ApiPrincipal, code: string, questionId: string, input: unknown) {
  await organization(principal);
  const room = await resolveApiRoom(principal, code);
  const args = apiModerateQuestionInput.parse(input);
  const { data, error } = await db().rpc("api_moderate_question", {
    p_workspace_id: principal.workspaceId, p_room_id: room.id, p_question_id: resourceId(questionId), p_action: args.action,
  });
  if (error) writeError(error);
  // A hide receipt must not disclose hidden question text or retained comments.
  return { room: (await roomDtos([room]))[0], question: { id: data.id, status: data.status }, ...roomLinks(room.code) };
}

export async function apiAnswerQuestion(principal: ApiPrincipal, code: string, questionId: string, input: unknown) {
  await organization(principal);
  const room = await resolveApiRoom(principal, code);
  const args = apiAnswerQuestionInput.parse(input);
  const { data, error } = await db().rpc("api_answer_question", {
    p_workspace_id: principal.workspaceId, p_room_id: room.id, p_question_id: resourceId(questionId),
    p_answer: args.answer ?? undefined,
  });
  if (error) writeError(error);
  return { room: (await roomDtos([room]))[0], question: {
    id: data.id, status: data.status, answer: data.answer_body, answered_at: data.answered_at,
  }, ...roomLinks(room.code) };
}

export async function apiOpenRoom(principal: ApiPrincipal, code: string, input: unknown) {
  const orgId = await organization(principal);
  const room = await resolveApiRoom(principal, code);
  apiOpenRoomInput.parse(input);
  const allowance = await apiEntitlements(orgId);
  const { data, error } = await db().rpc("api_open_room", {
    p_workspace_id: principal.workspaceId, p_room_id: room.id, p_open_limit: allowance.openRoomLimit,
    p_participant_cap: allowance.participantCap, p_branding: allowance.branding,
  });
  if (error) writeError(error);
  return { room: (await roomDtos([data]))[0], ...roomLinks(data.code) };
}
