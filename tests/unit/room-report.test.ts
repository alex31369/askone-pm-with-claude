import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { PERMISSIONS_BY_ROLE, type Caller } from "@/lib/authz";
import type { resolveRoom } from "@/lib/rooms";
import { engagementLabel, roomReport } from "@/lib/room-report";
import { MAX_SURVEYS_PER_ROOM } from "@/lib/limits";

const mocks = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/app/actions", () => ({}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {} }) }));
vi.mock("@/lib/db", () => ({ db: () => ({ rpc: mocks.rpc }) }));
import { roomReportForRoom } from "@/lib/member-room-report";
import { listSurveys } from "@/lib/member-surveys";
import { RoomReport } from "@/components/screens/RoomReport";
import { SURVEY_SCREENS } from "@/lib/surveys";

// Real authorization, schema and server-rendered markup. Only aggregate SQL is
// mocked; the existing integration suite proves its math and current-vote model.
const resolved = {
  room: { id: "00000000-0000-4000-8000-000000000001", code: "ABC123" },
  workspace: { id: "workspace-a", kind: "organization", clerk_org_id: "org-a" },
} as NonNullable<Awaited<ReturnType<typeof resolveRoom>>>;
const member: Caller = { userId: "user-a", orgId: "org-a", orgRole: "org:moderator" };
const survey = { kind: "choice", correctOptionId: null,
  id: "00000000-0000-4000-8000-000000000002", question: "Private question", mode: "single", status: "closed", position: 1, resultsPublic: false,
  respondents: 3, options: [
    { id: "00000000-0000-4000-8000-000000000003", label: "A", position: 1, count: 2 },
    { id: "00000000-0000-4000-8000-000000000004", label: "B", position: 2, count: 1 },
  ],
};
const report = {
  participants: 4, engaged: 3, engagedPercent: 75,
  questions: { approved: 1, answered: 2, waiting: 3, hidden: 4 },
  upvotes: 5, askers: 2, votingNow: 1, surveys: [survey],
};
beforeEach(() => { vi.clearAllMocks(); mocks.rpc.mockResolvedValue({ data: report, error: null }); });

describe("member report boundary", () => {
  it("authorizes the resolved room before one aggregate query, including private survey counts", async () => {
    expect(await roomReportForRoom(resolved, member)).toEqual(report);
    expect(mocks.rpc).toHaveBeenCalledExactlyOnceWith("room_report", { p_room_id: resolved.room.id });
  });

  it("refuses another workspace and roles without room:read before SQL", async () => {
    for (const caller of [{ ...member, orgId: "org-b" }, { ...member, orgRole: "org:member" }]) {
      await expect(roomReportForRoom(resolved, caller)).rejects.toThrow("Not allowed: room:read");
    }
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it("does not couple report reads to survey management or weaken listSurveys", async () => {
    const original = PERMISSIONS_BY_ROLE.moderator;
    try {
      PERMISSIONS_BY_ROLE.moderator = ["room:read"];
      expect(await roomReportForRoom(resolved, member)).toEqual(report);
      await expect(listSurveys(resolved, member)).rejects.toThrow("Not allowed: survey:manage");
      PERMISSIONS_BY_ROLE.moderator = ["survey:manage"];
      await expect(roomReportForRoom(resolved, member)).rejects.toThrow("Not allowed: room:read");
      expect(mocks.rpc).toHaveBeenCalledTimes(1);
    } finally { PERMISSIONS_BY_ROLE.moderator = original; }
  });

  it("propagates a failed aggregate rather than showing a zero report", async () => {
    mocks.rpc.mockResolvedValue({ data: null, error: { code: "PT404", message: "room_not_found" } });
    await expect(roomReportForRoom(resolved, member)).rejects.toEqual({ code: "PT404", message: "room_not_found" });
  });
});

describe("report DTO and display", () => {
  it("strips identities and unknown nested fields while preserving private counts", () => {
    expect(roomReport.parse({ ...report, token_hash: "SECRET", participant_ids: ["SECRET"],
      questions: { ...report.questions, bodies: ["SECRET"] },
      surveys: [{ ...survey, answers: ["SECRET"], options: survey.options.map(option => ({ ...option, participant_ids: ["SECRET"] })) }],
    })).toEqual(report);
  });

  it.each([
    { participants: "4" }, { engaged: -1 }, { engaged: 5 }, { engagedPercent: 101 }, { engagedPercent: null },
    { upvotes: 1.5 }, { askers: undefined }, { votingNow: Infinity },
    { questions: { approved: 1, answered: 2, waiting: 3 } },
    { surveys: [{ ...survey, respondents: "3" }] },
    { surveys: [{ ...survey, options: survey.options.map(option => ({ ...option, count: -1 })) }] },
    { surveys: Array.from({ length: MAX_SURVEYS_PER_ROOM + 1 }, () => survey) },
  ])("rejects malformed report data %j", invalid => {
    expect(roomReport.safeParse({ ...report, ...invalid }).success).toBe(false);
  });

  it("renders an em dash for no denominator and preserves a real zero engagement percentage", () => {
    const empty = roomReport.parse({ participants: 0, engaged: 0, engagedPercent: null,
      questions: { approved: 0, answered: 0, waiting: 0, hidden: 0 }, upvotes: 0, askers: 0, votingNow: 0, surveys: [] });
    const html = renderToStaticMarkup(createElement(RoomReport, { report: empty, code: "ABC123", canSurvey: false }));
    expect(html).toContain('class="meter__value">—</b>');
    expect(html).toContain("0 of 0 engaged");
    expect(html).not.toContain("0%");
    expect(html).toContain("No surveys in this room.");
    expect(engagementLabel({ participants: 4, engagedPercent: 0 })).toBe("0%");
    expect(engagementLabel({ participants: 3, engagedPercent: 100 / 3 })).toBe("33%");
    expect(roomReport.safeParse({ ...empty, engagedPercent: 0 }).success).toBe(false);
  });

  it("renders private totals without duplicating the console's shared export controls", () => {
    const html = renderToStaticMarkup(createElement(RoomReport, { report: roomReport.parse(report), code: "ABC123", canSurvey: false }));
    expect(html).toContain('aria-labelledby="room-report-title"');
    expect(html).toContain("3 of 4 engaged");
    expect(html).toContain("75%");
    expect(html).toContain("3 answered");
    expect(html).toContain('aria-label="2 votes, 67%"');
    expect(html).toContain('aria-label="1 vote, 33%"');
    expect(html).toContain(`id="report-survey-${survey.id}"`);
    expect(html).not.toContain(`id="survey-${survey.id}"`);
    expect(html).not.toContain("<button");
    // Export gating is exercised on the real closed console in host-report and
    // room-actions: Report no longer carries a second permission surface.
    expect(html).not.toContain('/export');
  });

  // A closed console shows no management panel, so a draft listed under
  // "Survey results" is a card with no results, no reveal control and nowhere
  // to go. It has to account for itself instead of being silently inert.
  it.each([true, false])("explains a draft in the closed Report rather than offering a reveal, canSurvey=%s", canSurvey => {
    const data = roomReport.parse({ ...report, surveys: [{ ...survey, status: "draft", respondents: 0, options: survey.options.map(option => ({ ...option, count: 0 })) }] });
    const html = renderToStaticMarkup(createElement(RoomReport, { report: data, code: "ABC123", canSurvey }));
    expect(html).toContain("Never launched, so it has no results. Drafts are managed on an open room.");
    expect(html).not.toContain("<button");
    for (const sentence of Object.values(SURVEY_SCREENS)) expect(html).not.toContain(sentence);
    for (const zero of ["0 answered", "0 · 0%"]) expect(html).not.toContain(zero);
  });

  it("renders survey question and option HTML as text", () => {
    const text = '<script>alert("report")</script>';
    const data = roomReport.parse({ ...report, surveys: [{ ...survey, question: text, options: survey.options.map(option => ({ ...option, label: text })) }] });
    const html = renderToStaticMarkup(createElement(RoomReport, { report: data, code: "ABC123", canSurvey: false }));
    expect(html).toContain("&lt;script&gt;");
    expect(html).not.toContain("<script");
  });
});
