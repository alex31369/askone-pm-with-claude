import { describe, expect, it } from "vitest";

import PublishASurveyPage from "@/app/docs/publish-a-survey/page";
import {
  MAX_SURVEY_OPTION, MAX_SURVEY_OPTIONS, MAX_SURVEY_QUESTION, MAX_SURVEY_TEXT, MAX_SURVEYS_PER_ROOM, MIN_SURVEY_OPTIONS,
} from "@/lib/limits";
import { SURVEY_SCREENS } from "@/lib/surveys";
import { newSurveyInput } from "@/lib/validation";
import { bolded, links, markup, normalise, source, text } from "./support/docs";

/* `/docs/publish-a-survey`. The default that matters most here changed on
 * `2026-10-06` (owner: "By default show results everywhere incl. the app"):
 * the guide says "Participants see results" is ticked for every new survey,
 * and that sentence is held to `newSurveyInput` rather than to itself. */

const html = markup(PublishASurveyPage);
const guide = text(html);

const SURVEYS_PANEL = source("src/components/screens/SurveysPanel.tsx");
const SURVEY_EDITOR = source("src/components/screens/SurveyEditor.tsx");
const CLOSED_SCREENS = source("src/components/screens/ClosedSurveyScreens.tsx");
const AUDIENCE_SURVEY = source("src/components/screens/AudienceSurvey.tsx");
const CLOUD_SUBMISSIONS = source("src/components/screens/WordCloudSubmissions.tsx");

const QUOTED: ReadonlyArray<readonly [string, string]> = [
  ["Surveys", SURVEYS_PANEL],
  ["Choice", SURVEY_EDITOR],
  ["Single choice", SURVEY_EDITOR],
  ["Multiple choice", SURVEY_EDITOR],
  ["Quiz", SURVEY_EDITOR],
  ["Rating", SURVEY_EDITOR],
  ["1–5", SURVEY_EDITOR],
  ["1–10", SURVEY_EDITOR],
  ["Word cloud", SURVEY_EDITOR],
  ["New survey", SURVEYS_PANEL],
  ["Survey type", SURVEY_EDITOR],
  ["Survey question", SURVEY_EDITOR],
  ["Add option", SURVEY_EDITOR],
  ["Participants see results", SURVEY_EDITOR],
  ["Create survey", SURVEY_EDITOR],
  ["Edit", SURVEYS_PANEL],
  ["Delete survey", SURVEYS_PANEL],
  ["Launch", SURVEYS_PANEL],
  ["Answer", AUDIENCE_SURVEY],
  ["Hide", CLOUD_SUBMISSIONS],
  ["Responses", CLOUD_SUBMISSIONS],
  ["Close survey", SURVEYS_PANEL],
  ["Duplicate as a draft in this room", SURVEYS_PANEL],
  ["Remove from screens", CLOSED_SCREENS],
  ["Show again", CLOSED_SCREENS],
];
const EMPHASIS = [
  "…", "Before answering", "After answering, with results shared", "After answering, with results not shared",
  "Word clouds",
];

describe("the Publish a survey guide quotes controls the product renders", () => {
  it.each(QUOTED)("still renders %j", (quoted, file) => {
    expect(guide).toContain(quoted);
    expect(normalise(file)).toContain(quoted);
  });

  it("pins every bold phrase", () => {
    const pinned = new Set([...QUOTED.map(([quoted]) => quoted), ...EMPHASIS]);
    expect(bolded(html).filter(phrase => !pinned.has(phrase))).toEqual([]);
  });

  it("quotes the superseded-survey sentence from the module the console renders", () => {
    expect(guide).toContain(`"${SURVEY_SCREENS.superseded}"`);
  });
});

describe("the Publish a survey guide states the enforced facts", () => {
  it("says Participants see results starts ticked, which is true of every kind", () => {
    for (const kind of ["choice", "rating", "quiz", "word_cloud"] as const) {
      expect(newSurveyInput(kind).resultsPublic, kind).toBe(true);
    }
    expect(guide).toContain("Participants see results is ticked for every new survey");
    expect(SURVEY_EDITOR).toContain("checked={input.resultsPublic}");
  });

  it("states every limit from the constants the editor and SQL enforce", () => {
    expect(guide).toContain(`${MIN_SURVEY_OPTIONS} to ${MAX_SURVEY_OPTIONS} options of up to ${MAX_SURVEY_OPTION} characters each`);
    expect(guide).toContain(`one response of 1 to ${MAX_SURVEY_TEXT} characters`);
    expect(guide).toContain(`up to ${MAX_SURVEY_QUESTION} characters`);
    expect(guide).toContain(`up to ${MAX_SURVEYS_PER_ROOM} surveys`);
  });

  it("keeps the quiz key's disclosure in the editor's own words", () => {
    // Shown only after close, and only while shared — two conditions; the
    // guide must carry both or it promises a reveal the product withholds.
    expect(SURVEY_EDITOR).toContain("The correct answer is shown after the quiz closes, only while results are shared.");
    expect(guide).toContain("The correct answer is shown after the quiz closes, only while its results are shared.");
  });

  it("tells the live-results rule the panel tells the host", () => {
    expect(SURVEYS_PANEL).toContain("Only participants who have answered see them. The projector shows the totals when you close the survey.");
    expect(guide).toContain("only people who have answered it see them, and the projector shows them when you close it");
  });

  it("says launching needs an open room, which is when Launch is enabled", () => {
    expect(SURVEYS_PANEL).toContain('disabled={pending || roomStatus !== "open"}');
    expect(guide).toContain("Launching needs an open room");
  });

  it("links on to the results guide", () => {
    expect(links(html)).toContain("/docs/survey-results");
  });
});
