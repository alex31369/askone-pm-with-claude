import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/app/actions", () => ({}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {} }) }));
import { SurveysPanel } from "@/components/screens/SurveysPanel";
import { RoomReport } from "@/components/screens/RoomReport";
import { roomReport } from "@/lib/room-report";
import { memberSurvey, screenBatch, SURVEY_SCREENS, type Survey } from "@/lib/surveys";

// Owner, 2026-10-03: a finished survey stays on every phone and the wall until
// another takes its place, and the host needs to take it down and put it back.
// Real panels and the real batch rule; the action is the existing results flag,
// whose SQL and transport are covered in survey-actions and integration/surveys.
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
function survey(n: number, overrides: Partial<Survey> = {}): Survey {
  return memberSurvey.parse({ id: id(n), question: `Question ${n}`, kind: "choice", mode: "single", status: "closed",
    resultsPublic: true, position: n, respondents: 3, correctOptionId: null, options: [
      { id: id(100 + n * 2), label: "Yes", position: 1, count: 2 }, { id: id(101 + n * 2), label: "No", position: 2, count: 1 }],
    launchedAt: `2026-10-03T10:0${n}:00Z`, closedAt: `2026-10-03T11:0${n}:00Z`, ...overrides });
}
const panel = (surveys: Survey[], roomStatus: "open" | "closed" = "open") =>
  renderToStaticMarkup(createElement(SurveysPanel, { code: "ABC123", roomStatus, surveys }));
/** The markup of one survey card, by its question. */
function card(html: string, question: string) {
  const start = html.lastIndexOf("<article", html.indexOf(`>${question}</h3>`));
  return html.slice(start, html.indexOf("</article>", start));
}
const button = (label: string) => new RegExp(`<button[^>]*>${label}</button>`);

describe("which closed survey is on the screens", () => {
  it("is every live survey while one runs, otherwise the latest close batch — the same rule as the public snapshot", () => {
    const older = survey(1), latest = survey(2), sameBatch = survey(3, { closedAt: latest.closedAt });
    expect(screenBatch([older, latest, sameBatch]).map(s => s.id)).toEqual([latest.id, sameBatch.id]);
    const live = survey(4, { status: "live", closedAt: null });
    expect(screenBatch([older, latest, live]).map(s => s.id)).toEqual([live.id]);
    expect(screenBatch([survey(5, { status: "draft", launchedAt: null, closedAt: null })])).toEqual([]);
  });
});

describe("Remove from screens", () => {
  it("takes the card on screens down, says the results stay, and offers Show again", () => {
    const shown = card(panel([survey(1)]), "Question 1");
    expect(shown).toContain(SURVEY_SCREENS.on);
    expect(shown).toMatch(button("Remove from screens"));
    // The results themselves stay on the host's card either way.
    expect(shown).toContain("3 answered");
    const removed = card(panel([survey(1, { resultsPublic: false })]), "Question 1");
    expect(removed).toContain(SURVEY_SCREENS.off);
    expect(removed).toMatch(button("Show again"));
    expect(removed).toContain("3 answered");
    expect(removed).not.toContain("Remove from screens");
  });

  it("offers nothing on a closed survey no screen can show, whatever its flag says", () => {
    const html = panel([survey(1), survey(2, { resultsPublic: false })]);
    const older = card(html, "Question 1");
    expect(older).toContain(SURVEY_SCREENS.superseded);
    expect(older).not.toMatch(/Remove from screens|Show again/);
    expect(card(html, "Question 2")).toMatch(button("Show again"));
    // A live survey replaces every closed one; it keeps its own results tick.
    const running = panel([survey(1), survey(2, { status: "live", closedAt: null })]);
    expect(card(running, "Question 1")).toContain(SURVEY_SCREENS.superseded);
    expect(card(running, "Question 2")).toContain("Participants see results");
    expect(card(running, "Question 2")).not.toMatch(/Remove from screens|Show again/);
  });

  it("keeps the control on a closed room's wall — Zoom's host panel and the member Report alike", () => {
    // A closed room still shows its latest close batch until it is deleted.
    expect(card(panel([survey(1)], "closed"), "Question 1")).toMatch(button("Remove from screens"));
    const report = roomReport.parse({ participants: 4, engaged: 3, engagedPercent: 75, askers: 0, upvotes: 0, votingNow: 0,
      questions: { approved: 0, answered: 0, waiting: 0, hidden: 0 }, surveys: [survey(1), survey(2, { resultsPublic: false })] });
    const html = renderToStaticMarkup(createElement(RoomReport, { report, code: "ABC123", canSurvey: true }));
    expect(card(html, "Question 1")).toContain(SURVEY_SCREENS.superseded);
    expect(card(html, "Question 2")).toMatch(button("Show again"));
  });

  it("leaves the closed word cloud's response list in place and says only what the control does not", () => {
    const cloud = memberSurvey.parse({ id: id(9), question: "One word", kind: "word_cloud", mode: null, status: "closed", resultsPublic: true,
      position: 1, respondents: 1, options: [], words: [{ word: "clear", count: 1 }],
      submissions: [{ participantId: id(50), text: "clear", status: "approved" }], launchedAt: "2026-10-03T10:00:00Z", closedAt: "2026-10-03T11:00:00Z" });
    const html = card(panel([cloud]), "One word");
    expect(html).toContain(SURVEY_SCREENS.on);
    expect(html).toContain("Hide any response below.");
    expect(html).not.toContain("Everyone sees the closed cloud");
  });
});
