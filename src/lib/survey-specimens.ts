import type { PublicSurvey } from "./surveys";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const choices = ["A guided walkthrough", "Time to try it ourselves", "A deeper technical discussion"]
  .map((label, index) => ({ id: id(index + 20), label, position: index + 1, count: [3, 6, 3][index] }));
/** Real DTOs, fictional session: the landing uses the product's renderer. */
export const SURVEY_SPECIMENS: PublicSurvey[] = [
  { id: id(2), question: "What would help you take the next step?", kind: "choice", mode: "single", status: "closed", mine: [], answerKey: null,
    options: choices, disclosure: { state: "visible", aggregate: { respondents: 12, options: choices } } },
  { id: id(3), question: "What should we keep from today’s session?", kind: "word_cloud", mode: null, status: "closed", answered: false,
    disclosure: { state: "visible", aggregate: { respondents: 12, words: [
      { word: "Practical examples", count: 5 }, { word: "Time to experiment", count: 4 }, { word: "Open questions", count: 3 },
    ] } } },
];
