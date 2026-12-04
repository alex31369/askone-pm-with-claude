import { describe, expect, it } from "vitest";
import { surveyInput, surveyAnswer } from "@/lib/validation";
import { MAX_SURVEY_QUESTION, MAX_SURVEY_OPTION, MIN_SURVEY_OPTIONS, MAX_SURVEY_OPTIONS, MAX_SURVEYS_PER_ROOM } from "@/lib/limits";

// Real shared client/server schemas; database constraints have separate live
// coverage in integration/surveys*.test.ts.
const input = { kind: "choice", correctOption: null, question: "Which topic?", mode: "single", resultsPublic: false, options: ["Design", "Delivery"] };
const surveyId = "00000000-0000-4000-8000-000000000001";
const optionId = "00000000-0000-4000-8000-000000000002";

describe("survey bounds and plain text", () => {
  it("pins the SQL bounds and accepts both endpoints", () => {
    expect([MAX_SURVEY_QUESTION, MAX_SURVEY_OPTION, MIN_SURVEY_OPTIONS, MAX_SURVEY_OPTIONS, MAX_SURVEYS_PER_ROOM]).toEqual([200, 80, 2, 8, 50]);
    expect(surveyInput.safeParse(input).success).toBe(true);
    expect(surveyInput.safeParse({ ...input, question: "x".repeat(200), mode: "multiple", options: Array.from({ length: 8 }, (_, i) => `${i}${"x".repeat(79)}`) }).success).toBe(true);
  });

  it.each([
    { question: "" }, { question: "  " }, { question: "x".repeat(201) },
    { mode: "quiz" }, { resultsPublic: "false" }, { resultsPublic: null },
    { options: ["Only one"] }, { options: Array.from({ length: 9 }, (_, i) => `${i}`) },
    { options: ["A", " "] }, { options: ["A", "x".repeat(81)] },
    { options: [" Same ", "Same"] }, { options: ["A", null] },
  ])("refuses invalid fields %j", patch => {
    expect(surveyInput.safeParse({ ...input, ...patch }).success).toBe(false);
  });

  it("trims whitespace while preserving markup and distinct case", () => {
    expect(surveyInput.parse({ ...input, question: " <script>alert(1)</script> ", options: [" <img src=x onerror=alert(1)> ", "x", "X"] })).toEqual({
      ...input, question: "<script>alert(1)</script>", options: ["<img src=x onerror=alert(1)>", "x", "X"],
    });
  });

  it("accepts only one to eight distinct UUID choices and a survey UUID", () => {
    expect(surveyAnswer.parse({ surveyId, optionIds: [optionId] })).toEqual({ surveyId, optionIds: [optionId] });
    for (const patch of [{ surveyId: "forged" }, { optionIds: [] }, { optionIds: [optionId, optionId] }, { optionIds: ["forged"] }, { optionIds: [null] }, { optionIds: Array.from({ length: 9 }, (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`) }]) {
      expect(surveyAnswer.safeParse({ surveyId, optionIds: [optionId], ...patch }).success).toBe(false);
    }
  });
});
