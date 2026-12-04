import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/app/actions", () => ({
  saveQuestionAnswer: vi.fn(),
  markAnswered: vi.fn(), markUnanswered: vi.fn(), setPinned: vi.fn(),
  approveQuestion: vi.fn(), banParticipant: vi.fn(), rejectQuestion: vi.fn(), unapproveQuestion: vi.fn(),
}));
vi.mock("@/lib/participant-call", () => ({
  answerSurvey: vi.fn(), answerWordCloud: vi.fn(), askQuestion: vi.fn(), prepareParticipation: vi.fn(), setDisplayName: vi.fn(), setVote: vi.fn(),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn(), refresh: vi.fn() }) }));

import { ModeratedQuestions } from "@/components/screens/ModeratedQuestions";
import { ProjectorScreen, projectorQuestions } from "@/components/screens/ProjectorScreen";
import { RoomPage } from "@/components/screens/RoomPage";
import type { PublicRoom, Question } from "@/lib/rooms";
import type { PublicSurvey } from "@/lib/surveys";
import { NAME_MODERATION_BLOCKED } from "@/lib/moderation-copy";

const room: PublicRoom = { code: "ABC123", name: "Workshop", status: "open", here: 2, cap: 100,
  questionCount: 1, moderated: false, openFor: "4 min", closedOn: null, startsAt: null, startsTz: null };
const question = (over: Partial<Question> = {}): Question => ({
  id: "00000000-0000-4000-8000-000000000001", text: "What comes next?", answer: null, answeredAt: null,
  votes: 3, status: "approved", pinned: false, byName: null, mine: false, voted: false,
  createdAt: "2026-09-19T10:00:00.000Z", participantId: "00000000-0000-4000-8000-000000000002", ...over,
});
const liveSurvey = (id: string, question: string, optionId: string): PublicSurvey => ({
  id, question, kind: "choice", mode: "single", status: "live", mine: [], disclosure: { state: "private" },
  options: [{ id: optionId, label: "Yes", position: 1 }, { id: optionId.replace(/1$/, "2"), label: "No", position: 2 }],
});
const projectorCode = { url: "https://askone.example/r/ABC123", path: "", size: 21, quiet: 4, png: "" };

function moderatorRow(q: Question, canModerate = true, view: "moderate" | "audience" | "answered" = "moderate", canBan = false) {
  return renderToStaticMarkup(createElement(ModeratedQuestions, {
    code: room.code, questions: [q], canModerate, canBan, view,
  }));
}

describe("host question comments", () => {
  it("keeps participation available while the name control shows its active block", () => {
    const html = renderToStaticMarkup(createElement(RoomPage, { code: room.code, room, questions: [question()],
      view: "audience", answeredCount: 0, surveys: [], visitorName: null, banned: false, banExpiresAt: null,
      nameBlockedUntil: "2099-09-22T12:00:00.000Z", waitingOnModeration: 0,
      options: { sort: "top", cursor: null }, nextCursor: null }));
    expect(html).toContain(NAME_MODERATION_BLOCKED);
    expect(html).toMatch(/<button[^>]*class="field__you"[^>]*disabled=""[^>]*>Unavailable<\/button>/);
    expect(html).not.toContain("Guest · add a name");
    expect(html).toMatch(/<button[^>]*class="field__send"[^>]*>Ask<\/button>/);
  });

  it("renders hostile comment markup as text on the anonymous phone surface", () => {
    const attack = "</p><script>alert(1)</script>";
    const html = renderToStaticMarkup(createElement(RoomPage, { code: room.code, room,
      questions: [question({ answer: attack, answeredAt: "2026-09-19T10:01:00.000Z", status: "answered" })],
      view: "answered", answeredCount: 1,
      surveys: [], visitorName: null, banned: false, banExpiresAt: null, waitingOnModeration: 0,
      options: { sort: "top", cursor: null }, nextCursor: null }));
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(html).not.toContain("<script>alert(1)</script>");
    expect(html).toContain("From the host");
    expect(html).toContain("qrow__comment--answered");
    expect(html).toContain('aria-current="page"');
    expect(html).toContain("Answered (1)");
  });

  it("offers Comment on approved and answered rows only under question:moderate", () => {
    expect(moderatorRow(question())).toContain(" Comment</button>");
    expect(moderatorRow(question({ status: "answered" }), true, "answered")).toContain(" Comment</button>");

    const pending = moderatorRow(question({ status: "pending" }));
    expect(pending).not.toMatch(/ Comment<\/button>| Edit comment<\/button>/);
    expect(moderatorRow(question(), false)).not.toMatch(/ Comment<\/button>| Edit comment<\/button>/);
    expect(moderatorRow(question(), true, "audience")).not.toMatch(/ Comment<\/button>| Edit comment<\/button>/);
    const audienceComment = moderatorRow(question({ answer: "Visible in Audience view." }), true, "audience");
    expect(audienceComment).toContain("From the host");
    expect(audienceComment).toContain("Visible in Audience view.");

    const retained = moderatorRow(question({ status: "pending", answer: "Keep this visible while it waits." }));
    expect(retained).toContain("Keep this visible while it waits.");
    expect(retained).toContain("From the host");
    expect(retained).not.toMatch(/ Comment<\/button>| Edit comment<\/button>/);
  });

  it("uses a labelled comment action instead of an Answer label or pencil", () => {
    const empty = moderatorRow(question());
    const filled = moderatorRow(question({ answer: "Recorded for everyone." }));
    expect(empty).toContain("lucide-message-square-plus");
    expect(filled).toContain("lucide-message-square-text");
    expect(filled).toContain(" Edit comment</button>");
    for (const markup of [empty, filled]) {
      expect(markup).not.toContain("lucide-pencil");
      expect(markup).not.toMatch(/>Answer<\//);
    }
  });

  it("puts Send back first inside More, not in the approved row's action line", () => {
    const markup = moderatorRow(question(), true, "moderate", true);
    const actionsStart = markup.indexOf('<div class="qrow__actions">');
    const actionsEnd = markup.indexOf("</div>", actionsStart);
    expect(actionsStart).toBeGreaterThan(-1);
    expect(markup.slice(actionsStart, actionsEnd)).not.toContain("Send back");
    expect(markup).toContain('aria-label="More actions"');
    expect(markup.indexOf("Send back")).toBeGreaterThan(actionsEnd);
    expect(markup.indexOf("Send back")).toBeLessThan(markup.indexOf("Ban participant"));
  });

  it("labels comments From the host on the phone and wall", () => {
    const open = question({ answer: "An open host comment." });
    const phone = renderToStaticMarkup(createElement(RoomPage, { code: room.code, room, questions: [open],
      view: "audience", answeredCount: 0, surveys: [], visitorName: null, banned: false, banExpiresAt: null,
      waitingOnModeration: 0, options: { sort: "top", cursor: null }, nextCursor: null }));
    const wall = renderToStaticMarkup(createElement(ProjectorScreen, {
      room, questions: [open], surveys: [], code: projectorCode,
    }));
    expect(phone).toContain("From the host");
    expect(phone).toContain("lucide-message-square-text");
    expect(wall).toContain("From the host");
    expect(wall).toContain("projector__comment--open");
    expect(wall).not.toMatch(/>Answer<\//);
  });

  it("keeps commentless projector order and occupancy identical to the shipped ranking", () => {
    const rows = Array.from({ length: 10 }, (_, index) => question({ id: String(index), text: `Question ${index}`,
      votes: index, status: index > 7 ? "answered" : "approved", pinned: index === 3 }));
    const legacy = [...rows].sort((a, b) => {
      const aDone = a.status === "answered", bDone = b.status === "answered";
      if (aDone !== bDone) return aDone ? 1 : -1;
      if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
      return b.votes - a.votes;
    }).slice(0, 8);
    expect(projectorQuestions(rows, 8)).toEqual(legacy);
    const html = renderToStaticMarkup(createElement(ProjectorScreen, { room, questions: rows, surveys: [], code: projectorCode }));
    expect(html).not.toContain("projector__comment");
    expect(html.match(/class="projector__q"/g)).toHaveLength(8);
  });

  it("renders every live survey above questions on the phone and projector in snapshot order", () => {
    const surveys = [
      liveSurvey("00000000-0000-4000-8000-000000000011", "First live survey", "00000000-0000-4000-8000-000000000021"),
      liveSurvey("00000000-0000-4000-8000-000000000012", "Second live survey", "00000000-0000-4000-8000-000000000031"),
    ];
    const phone = renderToStaticMarkup(createElement(RoomPage, { code: room.code, room, questions: [question()],
      view: "audience", answeredCount: 0, surveys, visitorName: null, banned: false, banExpiresAt: null,
      waitingOnModeration: 0, options: { sort: "top", cursor: null }, nextCursor: null }));
    expect(phone.match(/Live survey/g)).toHaveLength(2);
    expect(phone.indexOf("First live survey")).toBeLessThan(phone.indexOf("Second live survey"));
    expect(phone.indexOf("Second live survey")).toBeLessThan(phone.indexOf("What comes next?"));

    const wall = renderToStaticMarkup(createElement(ProjectorScreen, { room, questions: [question()], surveys, code: projectorCode }));
    expect(wall.match(/Live survey/g)).toHaveLength(2);
    expect(wall.indexOf("First live survey")).toBeLessThan(wall.indexOf("Second live survey"));
    expect(wall.indexOf("Second live survey")).toBeLessThan(wall.indexOf("What comes next?"));
  });

  it("clamps an open wall comment to two lines and charges it exactly two slots", () => {
    const long = "x".repeat(1000);
    const open = question({ answer: long, votes: 9 });
    const second = question({ id: "second", text: "Second", votes: 8 });
    const third = question({ id: "third", text: "Third", votes: 7 });
    expect(projectorQuestions([open, second, third], 3).map(item => item.id))
      .toEqual([open.id, second.id]);

    const html = renderToStaticMarkup(createElement(ProjectorScreen, {
      room, questions: [open], surveys: [], code: projectorCode,
    }));
    expect(html).toContain("projector__comment--open");
    const css = readFileSync(new URL("../../design/kit.css", import.meta.url), "utf8");
    expect(css).toMatch(/\.projector__comment--open p\s*\{[^}]*-webkit-line-clamp:\s*2;/);
  });

  it("keeps a commented question on the call stage's single slot instead of emptying the stage", () => {
    // The Meet/Zoom stage has one question slot while a survey is up. An open
    // comment's cost must not exceed the budget, or the loop breaks on the
    // first item and the stage says the queue is empty (round 1a).
    const open = question({ answer: "Coming back to this after the break." });
    expect(projectorQuestions([open], 1)).toEqual([open]);
    const surveys = [liveSurvey("00000000-0000-4000-8000-000000000011", "A live survey", "00000000-0000-4000-8000-000000000021")];
    const stage = renderToStaticMarkup(createElement(ProjectorScreen, {
      room, questions: [open], surveys, code: projectorCode, compact: true,
    }));
    expect(stage).toContain("What comes next?");
    expect(stage).toContain("Coming back to this after the break.");
    expect(stage).not.toContain("The queue is empty");
  });

  it("shows an answered wall comment in full and keeps its length-based slot cost", () => {
    const long = "x".repeat(1000);
    const shown = projectorQuestions([question({ answer: long, answeredAt: "2026-09-19T10:01:00.000Z", status: "answered" }),
      question({ id: "second", text: "Second", votes: 3, status: "answered" }),
      question({ id: "third", text: "Third", votes: 3, status: "answered" })], 8);
    expect(shown.map(item => item.answer)).toContain(long);
    expect(shown.map(item => item.id)).toEqual(["00000000-0000-4000-8000-000000000001", "second"]);

    const html = renderToStaticMarkup(createElement(ProjectorScreen, {
      room, questions: [question({ answer: long, status: "answered" })], surveys: [], code: projectorCode,
    }));
    expect(html).toContain("projector__comment--answered");
    expect(html).not.toContain("projector__comment--open");
  });
});
