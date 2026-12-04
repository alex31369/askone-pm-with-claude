import { createElement, type ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

// Real console composition and kit markup; provider widgets, actions and router
// are inert. Database authorization lives in room-report/room-read-mapping tests.
vi.mock("@clerk/nextjs", () => ({ OrganizationSwitcher: () => null, UserButton: () => null, useClerk: () => ({ openOrganizationProfile: () => {} }) }));
vi.mock("@/components/screens/WorkspaceOrganizationSwitcher", () => ({ WorkspaceOrganizationSwitcher: () => null }));
vi.mock("@/app/actions", () => ({}));
vi.mock("@/app/email-actions", () => ({}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {} }) }));
import { HostRoom } from "@/components/screens/HostRoom";
import { SURVEY_SCREENS } from "@/lib/surveys";

const props: ComponentProps<typeof HostRoom> = {
  room: { id: "room-a", code: "ABC123", name: "Workshop", description: null, status: "closed", here: 3,
    cap: 100, questionCount: 0, waiting: 0, answered: 0, moderated: true, openFor: "—", createdAt: "2026-09-16T10:00:00Z",
    openedAt: "2026-09-16T10:00:00Z", startsAt: null, startsTz: null, closedOn: "Sep 16",
    closedAt: "2026-09-16T11:00:00Z", purgeNote: null, joinedTotal: 4 },
  report: { participants: 4, engaged: 3, engagedPercent: 75,
    questions: { approved: 0, answered: 0, waiting: 0, hidden: 0 }, upvotes: 0, askers: 0, votingNow: 0,
    surveys: [{ kind: "choice", correctOptionId: null, id: "00000000-0000-4000-8000-000000000001", question: "Private results", mode: "single",
      status: "closed", resultsPublic: false, position: 1, respondents: 3, options: [
        { id: "00000000-0000-4000-8000-000000000002", label: "A", position: 1, count: 2 },
        { id: "00000000-0000-4000-8000-000000000003", label: "B", position: 2, count: 1 },
      ] }] },
  surveys: [], questions: [], options: { sort: "top", cursor: null }, nextCursor: null,
  workspace: { label: "Organization", plan: "Free", openRoomLimit: 1, participantCap: 100, role: "moderator",
    canManage: false, canTokens: false, canBilling: false, canModerate: false, canSurvey: false, canBan: false },
  code: { url: "https://askone.example/r/ABC123", path: "", size: 21, quiet: 4, png: "" },
  emailSent: false, emailConfigured: false, canRetryEmail: false,
};
const html = (overrides: Partial<ComponentProps<typeof HostRoom>> = {}) => renderToStaticMarkup(createElement(HostRoom, { ...props, ...overrides }));

describe("closed console Report composition", () => {
  it.each(["prepared", "open", "closed"] as const)("keeps home navigation outside %s room actions and only edits names under room:manage", status => {
    for (const canManage of [false, true]) {
      const markup = html({ room: { ...props.room, status }, workspace: { ...props.workspace, canManage } });
      expect(markup).toMatch(/<a class="bar__home" href="\/rooms">AskOne<\/a>/);
      const back = markup.match(/<a\b[^>]*class="page__back"[^>]*>[\s\S]*?<\/a>/)?.[0];
      expect(back).toContain('href="/rooms"');
      expect(back).toContain("All rooms");
      expect(markup.indexOf(back!)).toBeLessThan(markup.indexOf('class="page__head"'));
      expect(markup.match(/All rooms/g)).toHaveLength(1);
      expect(markup.includes('aria-label="Edit room name"')).toBe(canManage && status !== "prepared");
      expect(markup.includes('aria-label="Upcoming room details"')).toBe(canManage && status === "prepared");
      expect(markup).not.toMatch(/<form[^>]*aria-label="Edit room name"/);
      // Resting open/closed screens expose the name as text, never an input.
      expect(markup.includes('aria-label="Room name"')).toBe(canManage && status === "prepared");
    }
  });

  it.each(["open", "prepared"] as const)("keeps Report absent on %s even if aggregate props exist", status => {
    const markup = html({ room: { ...props.room, status } });
    expect(markup).not.toContain('id="room-report-title"');
    expect(markup.includes("Active now")).toBe(status === "open");
  });

  it("shows the closed Report and a reading link, without a join invitation or survey permissions", () => {
    const markup = html();
    expect(markup).toContain('id="room-report-title"');
    expect(markup).toContain("3 answered");
    expect(markup).not.toContain("Active now");
    expect(markup).not.toContain("New survey");
    const readLink = markup.match(/<a\b[^>]*>Read the Q&amp;A<\/a>/)?.[0];
    expect(readLink).toContain('href="/r/ABC123"');
    expect(readLink).toContain('target="_blank"');
    expect(readLink).toContain('rel="noopener noreferrer"');
    expect(markup).toContain("Read the Q&amp;A");
    expect(markup).toContain("The Q&amp;A stays readable after the room closes.");
    expect(markup).not.toContain("Join code");
    expect(markup).not.toContain("Show QR");
    expect(markup).not.toContain("QR beside it");
    expect(markup).toContain("No questions to show.");
    expect(markup).toContain("New questions, votes and survey answers are off.");
    expect(markup).not.toContain('class="qr');
  });

  it.each([true, false])("checks only canManage=%s for all console export links", canManage => {
    const markup = html({ workspace: { ...props.workspace, canManage } });
    const paths = [...markup.matchAll(/href="(\/rooms\/ABC123\/export[^\"]*)"/g)].map(match => match[1]);
    expect(paths).toEqual(canManage ? ["/rooms/ABC123/export", "/rooms/ABC123/export/surveys"] : []);
  });

  it("renders each survey once and keeps only reveal controls in the closed Report", () => {
    const markup = html({ surveys: props.report!.surveys, workspace: { ...props.workspace, canSurvey: true } });
    const ids = [...markup.matchAll(/\sid="([^\"]+)"/g)].map(match => match[1]);
    expect(new Set(ids).size).toBe(ids.length);
    expect(markup).toContain(SURVEY_SCREENS.off);
    expect(markup).toMatch(/<button[^>]*>Show again<\/button>/);
    // One card, folded to one line on the console (call 3, `2026-11-07`):
    // its count is on the line and again in the body it opens to.
    expect(markup.match(/class="panel survey(?: survey--folded)?"/g)).toHaveLength(1);
    expect(markup).toContain('class="panel survey survey--folded"');
    expect(markup.match(/3 answered/g)).toHaveLength(2);
    expect(markup).toContain('<span class="survey__line-meta">3 answered</span>');
    expect(markup).not.toContain("New survey");
    expect(markup).not.toContain("Duplicate");
    expect(markup).not.toContain(">Surveys</h2>");
    expect(markup).not.toContain('/export');
  });

  // The console already splits its footnote by permission while a room is open
  // — "Only an administrator can close it" — and did not on the other two
  // states, so a moderator was told the Q&A "remains available to read and
  // export" beside a screen holding no export link, and that nobody can join a
  // prepared room "until you open the room" when opening is not theirs to do.
  // Asserted as the capability rather than as the sentence: the claim is that
  // no state promises this caller something `canManage` gates.
  it.each(["closed", "open", "prepared"] as const)("never promises a moderator a host's control on a %s room", status => {
    const markup = html({ room: { ...props.room, status } });
    expect(markup).not.toMatch(/href="[^"]*\/export/);
    expect(markup).not.toMatch(/read and export/i);
    expect(markup).not.toMatch(/until you open the room/i);
    expect(markup).not.toMatch(/\byou (can |may )?(close|open|reopen|export)\b/i);
  });

  it.each(["closed", "prepared"] as const)("still offers the host the control on a %s room", status => {
    const markup = html({ room: { ...props.room, status }, workspace: { ...props.workspace, canManage: true } });
    expect(markup).toMatch(status === "closed" ? /read and export/ : /until you open the room/);
  });
  it("keeps result visibility gated by canSurvey independently of exports", () => {
    for (const canSurvey of [true, false]) for (const canManage of [true, false]) {
      const markup = html({ workspace: { ...props.workspace, canManage, canSurvey } });
      expect(/<button[^>]*>Show again<\/button>/.test(markup)).toBe(canSurvey);
      expect(markup.includes('/export')).toBe(canManage);
    }
  });
});
