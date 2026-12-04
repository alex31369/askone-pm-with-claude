import { z } from "zod";
import { MAX_DISPLAY_NAME, MAX_QUESTION, MAX_QUESTION_ANSWER, MAX_ROOM_DESCRIPTION, MAX_ROOM_NAME,
  MAX_SURVEY_QUESTION, MAX_SURVEY_OPTION, MIN_SURVEY_OPTIONS, MAX_SURVEY_OPTIONS, MAX_SURVEY_TEXT } from "./limits";
import { canonicalizeTimeZone, wallTimeToInstant } from "./time";

/* Shape validation, client and server, from one place.
   Pure: no database, no request, so the unit suite can hold it.

   Text is plain text and stays plain text — React escapes it on render and
   nothing here ever produces markup. The limits match the database's own
   checks, so a request that slips past this still meets a constraint. */

export { MAX_QUESTION, MAX_QUESTION_ANSWER, MAX_DISPLAY_NAME, MAX_ROOM_NAME, MAX_ROOM_DESCRIPTION } from "./limits";

/** A question: plain text, 1–300 characters after trimming. */
export const questionBody = z.string().trim().min(1).max(MAX_QUESTION);

/** One editable plain-text answer. Empty removes the written answer; status is
 *  intentionally owned by the write transaction rather than this shape. */
export const questionAnswer = z.string().trim().max(MAX_QUESTION_ANSWER)
  .transform(value => value === "" ? null : value);

/** A display name. Empty means "stay a guest" and is stored as null. */
export const displayName = z
  .string()
  .trim()
  .max(MAX_DISPLAY_NAME)
  .transform((value) => (value === "" ? null : value));

/** A room name. Empty means "name it for me". */
export const roomName = z.string().trim().max(MAX_ROOM_NAME);

/** A local Starts field becomes a canonical zone plus an instant. Blank means
 * undated, so the browser's zone is irrelevant until a date is supplied. */
export const roomSchedule = z.object({
  startsAt: z.string().max(40),
  startsTz: z.string().max(64),
}).transform((value, context) => {
  if (!value.startsAt) return { startsAt: null, startsTz: null };
  try {
    const startsTz = canonicalizeTimeZone(value.startsTz);
    return { startsAt: wallTimeToInstant(value.startsAt, startsTz).toISOString(), startsTz };
  } catch {
    context.addIssue({ code: "custom", message: "Enter a valid start date and time zone." });
    return z.NEVER;
  }
});

export const preparedRoomInput = z.object({
  name: roomName,
  startsAt: z.string(),
  startsTz: z.string(),
});
export type PreparedRoomInput = z.input<typeof preparedRoomInput>;

export const roomModerationMode = z.enum(["none", "manual", "ai"]);

/** The snapshot the host explicitly confirms; a digest detects a replacement
 * pending question even when the displayed count has not changed. */
export const moderationConfirmation = z.object({
  moderated: z.boolean(),
  moderation: roomModerationMode.optional(),
  pendingCount: z.number().int().nonnegative(),
  pendingToken: z.string().regex(/^[0-9a-f]{32}$/),
}).transform(value => ({ ...value, moderation: value.moderation ?? (value.moderated ? "manual" as const : "none" as const) }));
export type ModerationConfirmation = z.infer<typeof moderationConfirmation>;
export const roomModerationInput = z.object({
  moderation: roomModerationMode.optional(),
  moderated: z.boolean().optional(),
  pendingToken: z.string().regex(/^[0-9a-f]{32}$/),
}).refine(value => value.moderation !== undefined || value.moderated !== undefined)
  .transform(value => ({ ...value, moderation: value.moderation ?? (value.moderated ? "manual" as const : "none" as const) }));
export type RoomModerationInput = z.infer<typeof roomModerationInput>;

/** A room's description: optional, multiple lines, plain text — the same
 *  "text stays text" rule as a question. Empty means "no description" and is
 *  stored as null, not as an empty string. */
export const roomDescription = z
  .string()
  .trim()
  .max(MAX_ROOM_DESCRIPTION)
  .transform((value) => (value === "" ? null : value));

/** The public id in the URL: six characters, case-insensitive to type. */
export const roomCode = z
  .string()
  .trim()
  .transform((value) => value.toUpperCase())
  .pipe(z.string().regex(/^[A-Z0-9]{6}$/));

export const id = z.uuid();

/** Collapse Unicode/SQL whitespace only. Case, punctuation and diacritics remain
 * in the stored display form; SQL groups case-insensitively at read time. */
export const surveyText = z.string().transform(value => value.replace(/[\s\u0085]+/gu, " ").trim())
  .refine(value => [...value].length >= 1 && [...value].length <= MAX_SURVEY_TEXT, "Use 1–40 characters.");
export const wordCloudAnswer = z.object({ surveyId: id, text: surveyText });

/** The same plain-text and cardinality contract as create/update_survey. */
const surveyInputBase = z.object({
  question: z.string().trim().min(1).max(MAX_SURVEY_QUESTION),
  resultsPublic: z.boolean(),
});
export const surveyInput = z.discriminatedUnion("kind", [
  surveyInputBase.extend({ kind: z.literal("word_cloud"), mode: z.null() }),
  surveyInputBase.extend({
  kind: z.literal("choice"),
  mode: z.enum(["single", "multiple"]),
  correctOption: z.number().int().nonnegative().nullable(),
  options: z.array(z.string().trim().min(1).max(MAX_SURVEY_OPTION))
    .min(MIN_SURVEY_OPTIONS).max(MAX_SURVEY_OPTIONS)
    .refine(options => new Set(options).size === options.length, "Each option must be different."),
  }).refine(value => value.correctOption === null || (value.mode === "single" && value.correctOption < value.options.length),
    "Mark one of the single-choice options as correct."),
  surveyInputBase.extend({
    kind: z.literal("rating"), mode: z.literal("single"),
    range: z.union([z.literal(5), z.literal(10)]),
    ratingMinLabel: z.string().trim().max(MAX_SURVEY_OPTION),
    ratingMaxLabel: z.string().trim().max(MAX_SURVEY_OPTION),
  }),
]);
export type SurveyInput = z.input<typeof surveyInput>;

/** Prepared, editable starting points for a host working in front of a room.
 *  Every kind starts with results shown (owner, 2026-10-06: "By default show results
 *  everywhere incl. the app"); the host unticks it, or removes a closed survey from
 *  screens later. The API defaults to the same thing (`apiSurveyInput`). */
export function newSurveyInput(type: "choice" | "rating" | "quiz" | "word_cloud"): SurveyInput {
  if (type === "word_cloud") return { kind: "word_cloud", mode: null, question: "What is one word you are taking away?", resultsPublic: true };
  if (type === "rating") return { kind: "rating", mode: "single", question: "How useful was this session?",
    resultsPublic: true, range: 5, ratingMinLabel: "Not useful", ratingMaxLabel: "Very useful" };
  if (type === "quiz") return { kind: "choice", mode: "single", question: "Which planet is closest to the Sun?",
    resultsPublic: true, options: ["Mercury", "Venus", "Earth", "Mars"], correctOption: 0 };
  return { kind: "choice", mode: "single", question: "What would you like to explore next?",
    resultsPublic: true, options: ["A practical example", "More discussion"], correctOption: null };
}

/** Explicit RPC shape: rating measurements are stored, never inferred on read. */
export function surveyWriteArgs(input: SurveyInput) {
  return { p_question: input.question, p_kind: input.kind, p_mode: input.mode, p_results_public: input.resultsPublic,
    p_options: input.kind === "rating" ? Array.from({ length: input.range }, (_, index) => String(index + 1)) : input.kind === "choice" ? input.options : [],
    p_scores: input.kind === "rating" ? Array.from({ length: input.range }, (_, index) => index + 1) : undefined,
    p_correct_position: input.kind === "choice" && input.correctOption !== null ? input.correctOption + 1 : undefined,
    p_rating_min_label: input.kind === "rating" ? input.ratingMinLabel : undefined,
    p_rating_max_label: input.kind === "rating" ? input.ratingMaxLabel : undefined };
}

/** Survey mode and option ownership are checked in the write transaction. */
export const surveyAnswer = z.object({
  surveyId: id,
  optionIds: z.array(id).min(1).max(MAX_SURVEY_OPTIONS)
    .refine(options => new Set(options.map(option => option.toLowerCase())).size === options.length,
      "Choose each option once."),
});

/** Parse or fail with a message a person can act on. */
export function parseOr<T>(schema: z.ZodType<T>, value: unknown, message: string): T {
  const result = schema.safeParse(value);
  if (!result.success) throw new ValidationError(message);
  return result.data;
}

export class ValidationError extends Error {}
