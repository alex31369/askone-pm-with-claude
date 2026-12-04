import { describe, expect, it } from "vitest";
import { apiCreateSurveyInput, apiSurveyInput } from "@/lib/api-contract";
import { newSurveyInput } from "@/lib/validation";

/* Results are shown by default, everywhere (owner, 2026-10-06): the console's survey
   form opens ticked and an API or MCP survey that omits show_results is public too.
   Round 1 of L8's review found the two defaults disagreeing; this pins them together. */
const base = { question: "Which planet is closest to the Sun?", options: ["Mercury", "Venus"] };
const input = (args: Record<string, unknown>) => apiSurveyInput(apiCreateSurveyInput.parse({ ...base, ...args }));

describe("survey result visibility defaults", () => {
  it.each([
    ["poll", "choice"],
    ["quiz", "quiz"],
    ["rating", "rating"],
    ["word_cloud", "word_cloud"],
  ] as const)("%s starts shown, through the API and in the console's %s form", (type, consoleType) => {
    const extra = type === "quiz" ? { correct_option: 0 } : type === "rating" || type === "word_cloud" ? { options: undefined } : {};
    expect(newSurveyInput(consoleType).resultsPublic).toBe(true);
    expect(input({ type, ...extra }).resultsPublic).toBe(true);
  });

  it("show_results=false keeps a survey private", () => {
    expect(input({ type: "quiz", correct_option: 0, show_results: false }).resultsPublic).toBe(false);
  });
});
