import { z } from "zod";
import { MAX_SURVEY_QUESTION, MAX_SURVEY_OPTION, MIN_SURVEY_OPTIONS, MAX_SURVEY_OPTIONS } from "./limits";
import { surveyText } from "./validation";

export type SurveyKind = "choice" | "rating" | "word_cloud";
export type SurveyMode = "single" | "multiple";
export type SurveyStatus = "draft" | "live" | "closed";
const count = z.number().int().nonnegative();
const option = z.object({ id: z.uuid(), label: z.string().min(1).max(MAX_SURVEY_OPTION), position: z.number().int().positive() });
const ratingOption = option.extend({ score: z.number().int().min(1).max(10) });
const choiceOptions = z.array(option).min(MIN_SURVEY_OPTIONS).max(MAX_SURVEY_OPTIONS);
const ratingOptions = z.array(ratingOption).refine(options => validScale(options));
const endLabel = z.string().min(1).max(MAX_SURVEY_OPTION).nullable();
export type SurveyOption = z.infer<typeof option>;
export type RatingOption = z.infer<typeof ratingOption>;
type Disclosure<T> = { state: "private" } | { state: "withheld" } | { state: "visible"; aggregate: T };
type ChoiceAggregate = { respondents: number; options: (SurveyOption & { count: number })[] };
type RatingAggregate = { respondents: number; average: number | null; options: (RatingOption & { count: number })[] };
type PublicBase = { id: string; question: string };
type ChoiceState = { status: "live" } | { status: "closed"; answerKey: { correctOptionId: string } | null };
/** Counts exist only inside visible disclosure. A live choice has no answer-key
 * property, irrespective of count disclosure. Every branch is an allowlist. */
export type PublicSurvey =
  | (PublicBase & ChoiceState & { kind: "choice"; mode: SurveyMode; options: SurveyOption[]; mine: string[]; disclosure: Disclosure<ChoiceAggregate> })
  | (PublicBase & { kind: "rating"; mode: "single"; status: "live" | "closed"; options: RatingOption[]; mine: string[];
      ratingMinLabel: string | null; ratingMaxLabel: string | null; disclosure: Disclosure<RatingAggregate> })
  | (PublicBase & { kind: "word_cloud"; mode: null; status: "live" | "closed";
      answered: boolean; disclosure: Disclosure<{ respondents: number; words: { word: string; count: number }[] }> });

function validScale(options: { score: number }[]) {
  return (options.length === 5 || options.length === 10)
    && new Set(options.map(option => option.score)).size === options.length
    && options.every(option => option.score >= 1 && option.score <= options.length);
}
const choiceAggregate = z.object({ respondents: count, options: z.array(option.extend({ count })).min(MIN_SURVEY_OPTIONS).max(MAX_SURVEY_OPTIONS) });
const word = z.object({ word: surveyText, count: z.number().int().positive() });
const cloudAggregate = z.object({ respondents: count, words: z.array(word) })
  .refine(result => result.words.reduce((sum, word) => sum + word.count, 0) === result.respondents);
const submission = z.object({ participantId: z.uuid(), text: surveyText, status: z.enum(["approved", "hidden"]) });
const ratingAggregate = z.object({ respondents: count, average: z.number().min(1).max(10).nullable(),
  options: z.array(ratingOption.extend({ count })).refine(options => validScale(options)),
}).refine(result => result.respondents === 0 ? result.average === null : result.average !== null && result.average <= result.options.length);
const sourceBase = z.object({ id: z.uuid(), question: z.string().min(1).max(MAX_SURVEY_QUESTION),
  status: z.enum(["live", "closed"]), resultsPublic: z.boolean(), mine: z.array(z.uuid()).max(10),
});
const sourceChoice = sourceBase.extend({ kind: z.literal("choice"), mode: z.enum(["single", "multiple"]), options: choiceOptions });
const sourceRating = sourceBase.extend({ kind: z.literal("rating"), mode: z.literal("single"), options: ratingOptions,
  ratingMinLabel: endLabel, ratingMaxLabel: endLabel });
const source = z.discriminatedUnion("kind", [sourceChoice, sourceRating]);
const sourceCloud = sourceBase.omit({ mine: true }).extend({ kind: z.literal("word_cloud"), mode: z.null(), answered: z.boolean() });

/** Validate public SQL independently of SQL's withholding. Unknown kinds, malformed
 * eligibility and incomplete aggregates fail closed. Never spread the raw payload. */
export function toPublicSurvey(value: unknown): PublicSurvey | null {
  const cloud = sourceCloud.safeParse(value);
  if (cloud.success) {
    if (cloud.data.status === "closed" && !cloud.data.resultsPublic) return null;
    const { id, question, kind, mode, status, answered } = cloud.data;
    // Keeping a private live cloud answerable is deliberate: the question and
    // receipt remain public, while resultsPublic controls only the aggregate.
    if (!cloud.data.resultsPublic) return { id, question, kind, mode, status, answered, disclosure: { state: "private" } };
    const aggregate = cloudAggregate.safeParse(value);
    if (!aggregate.success) return null;
    return { id, question, kind, mode, status, answered, disclosure: { state: "visible", aggregate: aggregate.data } };
  }
  const parsed = source.safeParse(value);
  if (!parsed.success) return null;
  const survey = parsed.data;
  if (survey.status === "closed" && !survey.resultsPublic) return null;
  const ids = new Set(survey.options.map(option => option.id));
  if (ids.size !== survey.options.length || new Set(survey.options.map(option => option.position)).size !== survey.options.length
    || survey.mine.some(id => !ids.has(id)) || new Set(survey.mine).size !== survey.mine.length
    || (survey.mode === "single" && survey.mine.length > 1)) return null;
  const common = { id: survey.id, question: survey.question, mine: survey.mine };
  const state = !survey.resultsPublic ? "private" : survey.status === "live" && survey.mine.length === 0 ? "withheld" : "visible";
  if (survey.kind === "rating") {
    const aggregate = state === "visible" ? ratingAggregate.safeParse(value) : null;
    if (aggregate && !aggregate.success) return null;
    return { ...common, kind: "rating", mode: "single", status: survey.status, options: survey.options,
      ratingMinLabel: survey.ratingMinLabel, ratingMaxLabel: survey.ratingMaxLabel,
      disclosure: aggregate?.success ? { state: "visible", aggregate: aggregate.data } : { state: state as "private" | "withheld" } };
  }
  const key = survey.status === "closed" ? z.object({ correctOptionId: z.uuid().nullable().optional() }).safeParse(value) : null;
  if (key && !key.success) return null;
  const correctOptionId = key?.success ? key.data.correctOptionId ?? null : null;
  if (correctOptionId && (survey.mode !== "single" || !ids.has(correctOptionId))) return null;
  const aggregate = state === "visible" ? choiceAggregate.safeParse(value) : null;
  if (aggregate && !aggregate.success) return null;
  return { ...common, kind: "choice", mode: survey.mode, options: survey.options,
    ...(survey.status === "live" ? { status: "live" as const } : { status: "closed" as const, answerKey: correctOptionId ? { correctOptionId } : null }),
    disclosure: aggregate?.success ? { state: "visible", aggregate: aggregate.data } : { state: state as "private" | "withheld" } };
}

/** Member aggregates are independent of public disclosure; no participant scores. */
export const surveyResults = z.discriminatedUnion("kind", [
  choiceAggregate.extend({ kind: z.literal("choice") }),
  ratingAggregate.safeExtend({ kind: z.literal("rating") }),
  cloudAggregate.safeExtend({ kind: z.literal("word_cloud"), options: z.array(option.extend({ count })).length(0) }),
]);
const memberBase = z.object({ id: z.uuid(), question: z.string().min(1).max(MAX_SURVEY_QUESTION),
  status: z.enum(["draft", "live", "closed"]), resultsPublic: z.boolean(), position: z.number().int().positive(), respondents: count,
  launchedAt: z.string().nullable().optional(), closedAt: z.string().nullable().optional() });
export const memberSurvey = z.discriminatedUnion("kind", [
  memberBase.extend({ kind: z.literal("choice"), mode: z.enum(["single", "multiple"]), correctOptionId: z.uuid().nullable(), options: choiceAggregate.shape.options }),
  memberBase.extend({ kind: z.literal("rating"), mode: z.literal("single"), ratingMinLabel: endLabel, ratingMaxLabel: endLabel,
    average: ratingAggregate.shape.average, options: ratingAggregate.shape.options }),
  memberBase.extend({ kind: z.literal("word_cloud"), mode: z.null(), options: z.array(option.extend({ count })).length(0), words: z.array(word), submissions: z.array(submission) }),
]);
export type Survey = z.infer<typeof memberSurvey>;

/** Rendering adapter after the allowlist: counts come only from visible disclosure. */
export function publicSurveyDisplay(survey: PublicSurvey) {
  if (survey.kind === "word_cloud") return { kind: survey.kind, mode: survey.mode, options: [],
    words: survey.disclosure.state === "visible" ? survey.disclosure.aggregate.words : [],
    respondents: survey.disclosure.state === "visible" ? survey.disclosure.aggregate.respondents : undefined };
  return { kind: survey.kind, mode: survey.mode, options: survey.disclosure.state === "visible" ? survey.disclosure.aggregate.options : survey.options,
    respondents: survey.disclosure.state === "visible" ? survey.disclosure.aggregate.respondents : undefined,
    average: survey.kind === "rating" && survey.disclosure.state === "visible" ? survey.disclosure.aggregate.average : undefined,
    ratingMinLabel: survey.kind === "rating" ? survey.ratingMinLabel : undefined,
    ratingMaxLabel: survey.kind === "rating" ? survey.ratingMaxLabel : undefined,
    correctOptionId: survey.kind === "choice" && survey.status === "closed" ? survey.answerKey?.correctOptionId : undefined };
}

/** Member-only projection of an unanswered visitor: no cookie or admission.
 * The member batch retains lifecycle timestamps so selection matches SQL,
 * including the latest private close suppressing an older revealed card. */
export function unansweredSurvey(survey: Survey): PublicSurvey | null {
  if (survey.status === "draft") return null;
  return toPublicSurvey({ ...survey, mine: [], answered: false });
}
function timestampKey(value: string | null | undefined) {
  if (!value) return "";
  // PostgreSQL JSON uses UTC. Keep all six fractional digits: JS Date alone
  // would collapse distinct launches within a millisecond and reorder by id.
  return new Date(value).toISOString().slice(0, 19) + "." + (value.match(/\.(\d+)/)?.[1] ?? "").padEnd(6, "0");
}
/** The surveys the public surfaces draw from now, before any is withheld:
 * every live survey, otherwise the latest close batch — SQL's selection in
 * `public_room_snapshot`. A closed survey outside it is on no screen and can
 * never return to one, because nothing reopens a survey. */
export function screenBatch<T extends Pick<Survey, "status" | "closedAt">>(surveys: T[]): T[] {
  const live = surveys.filter(survey => survey.status === "live");
  if (live.length) return live;
  const closed = surveys.filter(survey => survey.status === "closed");
  const batch = closed.map(survey => timestampKey(survey.closedAt)).sort().at(-1);
  return closed.filter(survey => timestampKey(survey.closedAt) === batch);
}
/** What the host is told about a closed survey and the screens. */
export const SURVEY_SCREENS = {
  on: "Participants and the projector see these results now.",
  off: "Removed from participants and the projector. The results stay here.",
  superseded: "No longer on screens: a newer survey took its place.",
} as const;
export function audienceSurveys(surveys: Survey[], roomStatus: "prepared" | "open" | "closed"): PublicSurvey[] {
  if (roomStatus === "prepared") return [];
  return screenBatch(surveys)
    .sort((a, b) => timestampKey(a.launchedAt).localeCompare(timestampKey(b.launchedAt)) || a.id.localeCompare(b.id))
    .map(unansweredSurvey).filter((survey): survey is PublicSurvey => survey !== null);
}
