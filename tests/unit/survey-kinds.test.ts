import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { Check, Survey } from "@/components/kit";
import { newSurveyInput, surveyInput, surveyWriteArgs } from "@/lib/validation";
import { publicSurveyDisplay, toPublicSurvey } from "@/lib/surveys";
import { surveyCsvRow } from "@/lib/export";

// Real validation, DTO, kit markup and CSV. No database, browser or providers.
vi.mock("next/link", () => ({ default: "a" }));
describe("editable survey defaults and kind validation", () => {
  it.each(["choice", "rating", "quiz", "word_cloud"] as const)("%s opens complete and editable", type => {
    const input = newSurveyInput(type);
    expect(surveyInput.safeParse(input).success).toBe(true);
    expect(input.question.length).toBeGreaterThan(0);
    if (input.kind === "rating") expect(input).toMatchObject({ range: 5, ratingMinLabel: "Not useful", ratingMaxLabel: "Very useful" });
    else if (input.kind === "choice") {
      expect(input.options.every(option => option.length > 0)).toBe(true);
      expect(input.correctOption).toBe(type === "quiz" ? 0 : null);
    }
  });
  it("rating ranges and optional plain-text ends validate on the shared client/server schema", () => {
    const rating = newSurveyInput("rating");
    for (const range of [5, 10]) expect(surveyInput.safeParse({ ...rating, range, ratingMinLabel: "", ratingMaxLabel: "<script>High</script>" }).success).toBe(true);
    for (const patch of [{ range: 6 }, { mode: "multiple" }, { ratingMinLabel: "x".repeat(81) }])
      expect(surveyInput.safeParse({ ...rating, ...patch }).success).toBe(false);
  });
  it("quiz correctness is an option of single-choice choice, never a kind or mode", () => {
    const quiz = newSurveyInput("quiz");
    for (const patch of [{ kind: "quiz" }, { mode: "quiz" }, { mode: "multiple" }, { correctOption: -1 }, { correctOption: 4 }, { correctOption: 1.5 }])
      expect(surveyInput.safeParse({ ...quiz, ...patch }).success).toBe(false);
    expect(surveyWriteArgs(quiz)).toMatchObject({ p_kind: "choice", p_mode: "single", p_correct_position: 1 });
  });
  it("the rating write carries every score explicitly and does not use end labels as options", () => {
    const parsed = surveyInput.parse({ ...newSurveyInput("rating"), range: 10 });
    expect(surveyWriteArgs(parsed)).toMatchObject({ p_kind: "rating", p_scores: [1,2,3,4,5,6,7,8,9,10],
      p_options: ["1","2","3","4","5","6","7","8","9","10"], p_rating_min_label: "Not useful" });
  });
});
describe("kind presentation and plain-text safety", () => {
  const id = "00000000-0000-4000-8000-000000000001";
  const options = Array.from({ length: 5 }, (_, index) => ({ id: `00000000-0000-4000-8000-${String(index + 10).padStart(12, "0")}`,
    label: "Wrong if displayed", position: 5 - index, score: index + 1, count: index === 4 ? 1 : 0 }));
  it("renders stored rating scores, escaped ends, distribution and the existing display-face average meter", () => {
    const html = renderToStaticMarkup(createElement(Survey, { id, question: "<script>Question</script>", kind: "rating", mode: "single",
      status: "closed", options, average: 5, respondents: 1, ratingMinLabel: "<img src=x>", ratingMaxLabel: "High" }));
    expect(html).toContain("1 — &lt;img src=x&gt;");
    expect(html).toContain("5 — High");
    expect(html).not.toContain("Wrong if displayed");
    expect(html).not.toMatch(/<script|<img/);
    // Off the wall the distribution reads across one row (call 3, `2026-11-07`).
    expect(html.match(/class="survey__step"/g)).toHaveLength(5);
    expect(html).toContain('aria-label="5: 1 vote, 100%"');
    expect(html).not.toContain("survey__result");
    expect(html).toContain('class="meter__value">5.0 <small>of 5</small>');
  });
  it("puts the rating average ahead of its distribution on the projector only", () => {
    const props = { id, question: "How useful?", kind: "rating" as const, mode: "single" as const,
      status: "closed" as const, options, average: 4.5, respondents: 2 };
    const wall = renderToStaticMarkup(createElement(Survey, { ...props, large: true }));
    expect(wall).toContain('class="survey__rating-average"');
    expect(wall.indexOf("survey__rating-average")).toBeLessThan(wall.indexOf("survey__options"));
    const ordinary = renderToStaticMarkup(createElement(Survey, props));
    expect(ordinary).not.toContain("survey__rating-average");
    expect(ordinary.indexOf('class="survey__options"')).toBeLessThan(ordinary.indexOf('class="meter"'));
  });
  it("a private closed quiz is absent despite injected answer keys and counts", () => {
    const mapped = toPublicSurvey({ id, kind: "choice", mode: "single", status: "closed", question: "Quiz", resultsPublic: false,
      options: options.slice(0,2), mine: [options[0].id], correctOptionId: options[1].id, respondents: 999 });
    expect(mapped).toBeNull();
  });
  it("correct-answer selections use native radios and the existing round check appearance", () => {
    const html = renderToStaticMarkup(createElement(Check, { type: "radio", label: "Option 1 is correct", name: "correct", checked: true, readOnly: true }));
    expect(html).toContain('class="check check--radio"');
    expect(html).toContain('type="radio"'); expect(html).toContain("checked");
  });
  it("CSV carries machine scores, averages and correctness independently of public counts", () => {
    const row = { position: 1, question: "Rating", status: "closed", mode: "single", resultsPublic: false, option: "5", count: 2, respondents: 3 };
    expect(surveyCsvRow({ ...row, kind: "rating", score: 5, average: 4, correct: null })).toContain('"rating","5","","4"');
    expect(surveyCsvRow({ ...row, kind: "choice", score: null, average: null, correct: true })).toContain('"choice","","true",""');
    expect(surveyCsvRow({ ...row, kind: "rating", score: 5, average: 4, correct: null, lowLabel: "=LOW", highLabel: "<script>High</script>" }))
      .toContain('"\'=LOW","<script>High</script>"');
  });
});
