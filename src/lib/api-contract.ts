import { z } from "zod";
import { MAX_QUESTION_ANSWER, MAX_ROOM_DESCRIPTION, MAX_ROOM_NAME, MAX_SURVEY_OPTION, MAX_SURVEY_OPTIONS, MAX_SURVEY_QUESTION,
  MIN_SURVEY_OPTIONS } from "./limits";
import { roomDescription, questionAnswer, surveyInput, type SurveyInput } from "./validation";

export const API_TOKEN_SCOPES = ["rooms:read", "rooms:write"] as const;

export const mintTokenInput = z.object({
  id: z.uuid(),
  name: z.string().trim().min(1).max(80).refine(value => !/[\p{Cc}]/u.test(value)),
  scopes: z.tuple([z.literal("rooms:read"), z.literal("rooms:write")]).default([...API_TOKEN_SCOPES]),
});
/* `.describe()` below is metadata only: it reaches the host MCP's tools/list as
   each property's JSON Schema `description` and changes no parsing, here or in
   `/api/v1`. Each sentence states what the code already does (this schema,
   `host-api.ts`, the SQL it calls, `moderation-copy.ts`) and promises nothing new;
   the numbers come from `limits.ts`, so a limit and its description move together. */
const characters = (limit: number) => `${limit.toLocaleString("en-US")} characters`;
export const apiCreateRoomInput = z.object({
  name: z.string().trim().min(1).max(MAX_ROOM_NAME)
    .describe(`The room's name, shown to the audience and on the projector; 1 to ${characters(MAX_ROOM_NAME)}.`),
  description: roomDescription.optional()
    .describe(`Optional notes on what the room is for, seen only by the people who run it, not the audience. Plain text, up to ${characters(MAX_ROOM_DESCRIPTION)}; blank means none.`),
  moderation: z.enum(["none", "ai", "human"]).default("ai")
    .describe("How audience questions are moderated. none: they appear as soon as they are asked. ai (default): an AI hides abuse and spam, and anything it is unsure about waits for review. human: every question waits for a host or moderator to approve it."),
  open: z.boolean().default(true)
    .describe("true (default) opens the room to the audience at once; false creates it prepared, so nobody can join until open_room."),
  request_id: z.uuid().optional()
    .describe("A UUID you generate; resend the same one with the same fields to retry safely after a lost reply. If omitted, the server generates one and returns it."),
}).strict();
export const apiCloseSurveyInput = z.object({
  show_results: z.boolean().optional()
    .describe("Whether the audience may see this survey's results: true allows them, false hides them. Omit to keep the current setting."),
}).strict();
export const apiModerateQuestionInput = z.object({
  action: z.enum(["approve", "hide"])
    .describe("approve: the room sees a waiting question, or one the AI hid. hide: a waiting question is hidden and nobody sees it; only waiting questions can be hidden."),
}).strict();
export const apiAnswerQuestionInput = z.object({
  answer: questionAnswer.optional()
    .describe(`Optional written answer the audience sees under the question: plain text, up to ${characters(MAX_QUESTION_ANSWER)}. Omit it, or send blank text, to mark the question answered and keep any comment already saved.`),
}).strict();
export const apiOpenRoomInput = z.object({}).strict();
// The plugin's survey vocabulary; this surface always names an existing room.
export const apiCreateSurveyInput = z.object({
  question: z.string().trim().min(1).max(MAX_SURVEY_QUESTION)
    .describe(`The question the audience answers; plain text, 1 to ${characters(MAX_SURVEY_QUESTION)}.`),
  type: z.enum(["poll", "rating", "quiz", "word_cloud"])
    .describe("poll: people pick from options. quiz: options with one correct answer. rating: a score on a 1-5 or 1-10 scale. word_cloud: short free-text answers shown as a cloud."),
  options: z.array(z.string().trim().min(1).max(MAX_SURVEY_OPTION)
    .describe(`One answer option, 1 to ${characters(MAX_SURVEY_OPTION)}.`)).min(2).max(MAX_SURVEY_OPTIONS).optional()
    .describe(`Required for poll and quiz: ${MIN_SURVEY_OPTIONS} to ${MAX_SURVEY_OPTIONS} distinct answer options. Leave it out for rating and word_cloud.`),
  allow_multiple: z.boolean().optional()
    .describe("Poll only: true lets each person pick more than one option. Default false."),
  correct_option: z.number().int().nonnegative().optional()
    .describe("Quiz only, and required for a quiz: the zero-based index in options of the correct answer."),
  scale: z.union([z.literal(5), z.literal(10)]).optional()
    .describe("Rating only: 5 or 10 points. Default 5."),
  low_label: z.string().trim().max(MAX_SURVEY_OPTION).optional()
    .describe(`Rating only: optional label for the lowest score, up to ${characters(MAX_SURVEY_OPTION)}.`),
  high_label: z.string().trim().max(MAX_SURVEY_OPTION).optional()
    .describe(`Rating only: optional label for the highest score, up to ${characters(MAX_SURVEY_OPTION)}.`),
  room_title: z.string().trim().min(1).max(MAX_ROOM_NAME).optional()
    .describe("Plugin-compatible new-room title; unused because code selects an existing room."),
  show_results: z.boolean().optional()
    .describe("Whether the audience may see results. Default true, as in the console; false keeps them private. Screens show only the live surveys or the latest closed batch; close_survey can change this later."),
  launch: z.boolean().default(true)
    .describe("true (default) launches the survey at once, which needs an open room; false saves a draft. To launch a saved draft later, call again with the same survey fields, its request_id and launch=true."),
  request_id: z.uuid().optional()
    .describe("A UUID you generate; resend the same one to retry safely without creating a second survey. If omitted, the server generates one and returns it."),
}).strict();
export function apiSurveyInput(args: z.infer<typeof apiCreateSurveyInput>): SurveyInput {
  // Same default as the console's newSurveyInput: results shown, for every kind (owner,
  // 2026-10-06). Changing one without the other is what tests/unit/api-survey-defaults pins.
  const resultsPublic = args.show_results ?? true;
  return surveyInput.parse(args.type === "word_cloud"
    ? { kind: "word_cloud", mode: null, question: args.question, resultsPublic }
    : args.type === "rating"
    ? { kind: "rating", mode: "single", question: args.question, resultsPublic, range: args.scale ?? 5,
        ratingMinLabel: args.low_label ?? "", ratingMaxLabel: args.high_label ?? "" }
    : { kind: "choice", mode: args.type === "poll" && args.allow_multiple ? "multiple" : "single",
        question: args.question, resultsPublic, options: args.options ?? [],
        correctOption: args.type === "quiz" ? args.correct_option ?? -1 : null });
}
export const apiPageInput = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(50)
    .describe("How many results to return in this page, from 1 to 100. Default 50."),
  cursor: z.string().max(1200).optional()
    .describe("next_cursor from the previous page, passed unchanged; omit for the first page."),
}).strict();
export const apiQaInput = apiPageInput.extend({ sort: z.enum(["top", "recent"]).default("top") });
export const apiCode = z.string().regex(/^[A-Za-z0-9]{6}$/);

export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string, public retryAfter?: number) {
    super(message);
  }
}

/** The usage log's outcome for a response built here, kept beside the
 *  response rather than in it: a header would change what the caller receives.
 *  `mcp-call-log.ts` reads it; nothing else does. */
const OUTCOMES = new WeakMap<Response, string>();
export function withOutcome(response: Response, outcome: string): Response {
  OUTCOMES.set(response, outcome);
  return response;
}
export function responseOutcome(response: Response): string | undefined {
  return OUTCOMES.get(response);
}

export function apiJson(value: unknown, status = 200, extra: Record<string, string> = {}) {
  return Response.json(value, { status, headers: {
    "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff", ...extra,
  } });
}

export function apiFailure(error: unknown) {
  const failure = error instanceof ApiError ? error : error instanceof z.ZodError
    ? new ApiError(400, "invalid_request", "Invalid request parameters.")
    : new ApiError(500, "internal_error", "The request could not be completed.");
  return withOutcome(apiJson({ error: { code: failure.code, message: failure.message } }, failure.status, {
    ...(failure.retryAfter ? { "Retry-After": String(failure.retryAfter) } : {}),
    ...(failure.status === 401 ? { "WWW-Authenticate": "Bearer" } : {}),
  }), failure.code);
}

export function encodeApiCursor(value: unknown) {
  return Buffer.from(JSON.stringify(value)).toString("base64url");
}

export function decodeApiCursor<T>(value: string | undefined, schema: z.ZodType<T>): T | undefined {
  if (value === undefined) return undefined;
  try {
    if (!value || value.length > 1200 || !/^[\w-]+$/.test(value)) throw new Error();
    return schema.parse(JSON.parse(Buffer.from(value, "base64url").toString("utf8")));
  } catch { throw new ApiError(400, "invalid_cursor", "The cursor is invalid for this request."); }
}

export function apiReadOnlyMethod() {
  return apiMethodNotAllowed("GET, HEAD", "Use GET for this endpoint.");
}

export function apiMethodNotAllowed(allow: string, message = `Use ${allow} for this endpoint.`) {
  return withOutcome(apiJson({ error: { code: "method_not_allowed", message } }, 405, { Allow: allow }), "method_not_allowed");
}
