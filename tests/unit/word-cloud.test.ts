import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Survey } from "@/components/kit/Survey";
import { WordCloud, cloudWeight } from "@/components/kit/WordCloud";
import { newSurveyInput, surveyInput, surveyText, surveyWriteArgs } from "@/lib/validation";
import { memberSurvey, publicSurveyDisplay, toPublicSurvey } from "@/lib/surveys";
import { surveyCsvRow } from "@/lib/export";

// Real schemas, DTO allowlists and escaped markup; no SQL, identity or browser.
const cloud = { id: "00000000-0000-4000-8000-000000000001", kind: "word_cloud", mode: null,
  question: "One word?", status: "live", resultsPublic: true, answered: false,
  words: [{ word: "Clear", count: 2 }], respondents: 2, options: [], submissions: [{ text: "HIDDEN" }],
  participantId: "SECRET", correctOptionId: "SECRET", mine: ["SECRET"] };
describe("word-cloud contracts", () => {
  it("opens a complete editable optionless draft", () => {
    const input = surveyInput.parse(newSurveyInput("word_cloud"));
    expect(input.question).not.toBe("");
    expect(surveyWriteArgs(input)).toMatchObject({ p_kind: "word_cloud", p_mode: null, p_options: [], p_results_public: true });
    expect(surveyInput.safeParse({ ...input, question: " " }).success).toBe(false);
  });
  it("collapses all Unicode/SQL whitespace, keeps case/diacritics/punctuation and counts code points", () => {
    expect(surveyText.parse(" \tClÉar\n\u0085\u00a0\u1680\u2003\u2028\u2029\u202f\u205f\u3000\ufeff thinking! ")).toBe("ClÉar thinking!");
    expect(surveyText.parse("😀".repeat(40))).toHaveLength(80);
    for (const text of ["", "\n\t", "x".repeat(41)]) expect(surveyText.safeParse(text).success).toBe(false);
    expect(surveyText.parse("x".repeat(40))).toHaveLength(40);
  });
  it.each(["live", "closed"])("revealed %s clouds show aggregates to nonrespondents", status => {
    const mapped = toPublicSurvey({ ...cloud, status });
    expect(mapped).toEqual({ id: cloud.id, kind: "word_cloud", mode: null, question: cloud.question, status, answered: false,
      disclosure: { state: "visible", aggregate: { respondents: 2, words: [{ word: "Clear", count: 2 }] } } });
    expect(JSON.stringify(mapped)).not.toMatch(/SECRET|HIDDEN|participant|submissions|mine|correctOption/);
  });
  it("keeps a private live cloud answerable without rendering an empty cloud or zero summary", () => {
    const mapped = toPublicSurvey({ ...cloud, resultsPublic: false, answered: true });
    expect(mapped).toEqual({ id: cloud.id, kind: "word_cloud", mode: null, question: cloud.question, status: "live", answered: true,
      disclosure: { state: "private" } });
    expect(toPublicSurvey({ ...cloud, status: "closed", resultsPublic: false })).toBeNull();
    if (!mapped) throw new Error("private live cloud did not map");
    const display = publicSurveyDisplay(mapped);
    expect(display).toMatchObject({ words: [], respondents: undefined });
    const html = renderToStaticMarkup(createElement(Survey, { id: mapped.id, question: mapped.question, status: mapped.status, ...display }));
    expect(html).not.toMatch(/survey__cloud|visible responses|>0 visible responses</);
    const empty = toPublicSurvey({ ...cloud, respondents: 0, words: [] });
    if (!empty) throw new Error("empty public cloud did not map");
    const emptyHtml = renderToStaticMarkup(createElement(Survey, { id: empty.id, question: empty.question, status: empty.status, ...publicSurveyDisplay(empty) }));
    expect(emptyHtml).not.toMatch(/survey__cloud|visible responses|>0 visible responses</);
  });
  it("rejects invalid cloud totals and missing receipt state", () => {
    for (const patch of [{ respondents: 3 }, { words: [{ word: "x", count: 0 }] }, { answered: undefined }, { mode: "single" }])
      expect(toPublicSurvey({ ...cloud, ...patch })).toBeNull();
  });
  it("member parsing keeps only the bounded hide target/text/status", () => {
    const mapped = memberSurvey.parse({ ...cloud, position: 1, submissions: [{ participantId: cloud.id, text: "Clear", status: "approved", token: "SECRET" }] });
    expect(mapped).toHaveProperty("submissions", [{ participantId: cloud.id, text: "Clear", status: "approved" }]);
  });
  it("renders plain text, accessible counts, proportional bars and semantic weight classes", () => {
    const html = renderToStaticMarkup(createElement(WordCloud, { words: [{ word: "<script>alert(1)</script>", count: 2 }, { word: "Clear", count: 1 }] }));
    expect(html).toContain("&lt;script&gt;"); expect(html).not.toMatch(/<script/);
    expect(html).toContain('aria-label="2 responses"'); expect(html).toContain("survey__word--largest");
    expect(html).toContain('style="width:100%"');
    expect(html).toContain('style="width:50%"');
    expect(html.match(/survey__word-bar/g)).toHaveLength(2);
    expect(cloudWeight(1, 1)).toBe("base");
    expect([1, 3, 5, 7, 10].map(count => cloudWeight(count, 10))).toEqual(["base", "small", "medium", "large", "largest"]);
    const uniform = renderToStaticMarkup(createElement(WordCloud, { words: Array.from({ length: 50 }, (_, i) => ({ word: "Word " + i, count: 1 })) }));
    expect(uniform.match(/survey__word--base/g)).toHaveLength(50);
  });
  it("CSV formula-neutralizes the appended response while preserving the stable columns", () => {
    const csv = surveyCsvRow({ position: 1, question: "One word?", status: "closed", mode: null, resultsPublic: true,
      option: "", count: 2, respondents: 2, kind: "word_cloud", score: null, correct: null, average: null, response: "=sum(A1)" });
    expect(csv).toContain('"word_cloud"'); expect(csv).toContain('"\'=sum(A1)"');
  });
});
