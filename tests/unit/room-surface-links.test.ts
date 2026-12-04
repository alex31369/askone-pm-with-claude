import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/app/actions", () => ({ saveQuestionAnswer: vi.fn() }));
vi.mock("@/lib/participant-call", () => ({
  answerSurvey: vi.fn(), answerWordCloud: vi.fn(), askQuestion: vi.fn(), prepareParticipation: vi.fn(),
  prepareEmbedParticipation: vi.fn(), setDisplayName: vi.fn(), setVote: vi.fn(),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn(), refresh: vi.fn() }) }));

import { ProjectorScreen } from "@/components/screens/ProjectorScreen";
import { RoomPage } from "@/components/screens/RoomPage";
import { isPublicRoomPath } from "@/lib/embed-policy";
import type { PublicRoom, Question } from "@/lib/rooms";

/* The audience's room and the wall render without Clerk (`isPublicRoomPath`),
   and a client-side navigation does not re-render the root layout. So a
   same-tab `<Link>` from these screens to a page that needs Clerk — the
   landing's pricing table, `/pricing`, sign-in, the console — would arrive
   there without `ClerkProvider` and fail. Today every such link opens a new
   tab, which is a full load. This pins that: a link on these surfaces either
   stays under `/r/`, opens a new tab, or is not a page of this app. */

const room: PublicRoom = { code: "ABC123", name: "Workshop", status: "open", here: 2, cap: 100,
  questionCount: 1, moderated: false, openFor: "4 min", closedOn: null, startsAt: null, startsTz: null };
const question: Question = {
  id: "00000000-0000-4000-8000-000000000001", text: "What comes next?", answer: "Soon.", answeredAt: null,
  votes: 3, status: "approved", pinned: false, byName: null, mine: false, voted: false,
  createdAt: "2026-09-19T10:00:00.000Z", participantId: null,
};
const code = { url: "https://askone.example/r/ABC123", path: "", size: 21, quiet: 4, png: "" };

function links(html: string) {
  return [...html.matchAll(/<a\s([^>]*)>/g)].map(([, attributes]) => ({
    href: /href="([^"]*)"/.exec(attributes)?.[1] ?? "",
    newTab: /target="_blank"/.test(attributes),
  }));
}

function staysSafe({ href, newTab }: { href: string; newTab: boolean }) {
  if (newTab) return true;
  if (/^(mailto:|tel:)/.test(href)) return true;
  // Any host: an absolute link to our own `/pricing` is the same jump as a
  // relative one, and a test cannot know every origin the app is served from.
  if (/^https?:\/\//.test(href)) return isPublicRoomPath(new URL(href).pathname);
  return isPublicRoomPath(href.split("?")[0]);
}

describe("links on the audience's Clerk-free surfaces", () => {
  const surfaces = {
    "open room": renderToStaticMarkup(createElement(RoomPage, { code: room.code, room, questions: [question],
      view: "audience", answeredCount: 0, surveys: [], visitorName: null, banned: false, banExpiresAt: null,
      waitingOnModeration: 0, options: { sort: "top", cursor: null }, nextCursor: null })),
    "closed room": renderToStaticMarkup(createElement(RoomPage, { code: room.code, room: { ...room, status: "closed", closedOn: "Sep 19" },
      questions: [question], view: "answered", answeredCount: 0, surveys: [], visitorName: null, banned: false,
      banExpiresAt: null, waitingOnModeration: 0, options: { sort: "top", cursor: "x" }, nextCursor: "y" })),
    wall: renderToStaticMarkup(createElement(ProjectorScreen, { room, questions: [question], surveys: [], code })),
  };

  it("finds the footer's links, so the check below is not vacuous", () => {
    const hrefs = links(surfaces["open room"]).map(link => link.href);
    for (const page of ["/pricing", "/terms", "/privacy"]) expect(hrefs).toContain(page);
  });

  // The wall has no links at all, by design; the rule holds there trivially.
  it.each(Object.entries(surfaces))("%s: every link stays under /r/ or opens a new tab", (_name, html) => {
    expect(links(html).filter(link => !staysSafe(link))).toEqual([]);
  });
});
