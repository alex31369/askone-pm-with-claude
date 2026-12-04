import { readFileSync } from "node:fs";
import { parse } from "postcss";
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

import { PlanSummary } from "@/components/screens/PlanSummary";
import { ROOM_OFFER, RoomBrand } from "@/components/kit/RoomBrand";
import { RoomPage } from "@/components/screens/RoomPage";
import type { PublicRoom } from "@/lib/rooms";

// The acquisition slot ships on the one surface with no account behind it, so
// its only coverage that runs the real markup lives here: the visual set is
// outside the gate by owner decision, and a link that
// silently stopped opening in a new tab, or a demo disclosure that appeared in
// every room, would reach production with every suite green.

const room: PublicRoom = { code: "ABC123", name: "Workshop", status: "open", here: 2, cap: 100,
  questionCount: 0, moderated: false, openFor: "4 min", closedOn: null, startsAt: null, startsTz: null };

const page = (over: Partial<{ demo: boolean; embed: boolean; banned: boolean; room: PublicRoom }> = {}) =>
  renderToStaticMarkup(createElement(RoomPage, {
    code: room.code, room: over.room ?? room, questions: [], view: "audience", answeredCount: 0,
    surveys: [], visitorName: null, banned: over.banned ?? false, banExpiresAt: null, waitingOnModeration: 0,
    options: { sort: "top", cursor: null }, nextCursor: null,
    demo: over.demo ?? false, embed: over.embed ?? false,
  }));

describe("the open demo room's footer", () => {
  const render = (props: Parameters<typeof RoomBrand>[0]) => renderToStaticMarkup(createElement(RoomBrand, props));

  it("carries the three-line disclosure through the composed room screen", () => {
    // Component-only pins would stay green if RoomPage stopped forwarding
    // `demo && open && !embed` through Screen. Read the composed slot and its
    // order: it follows the visible room name and precedes the legal footer.
    const demoPage = page({ demo: true });
    const roomName = demoPage.indexOf('class="roomhead__name"');
    const slot = demoPage.indexOf('class="room-brand room-brand--cta"');
    const footer = demoPage.indexOf("<footer");
    expect(roomName).toBeGreaterThanOrEqual(0);
    expect(slot).toBeGreaterThan(roomName);
    expect(footer).toBeGreaterThan(slot);

    const hook = demoPage.indexOf("Like what you see?");
    const reset = demoPage.indexOf("This demo resets every few hours.");
    const offer = demoPage.indexOf(ROOM_OFFER);
    expect(demoPage).toContain('<strong class="room-brand__hook">Like what you see?</strong>');
    expect(reset).toBeGreaterThan(hook);
    expect(offer).toBeGreaterThan(reset);
    expect(render({ demo: true })).toContain(
      `<span class="room-brand__line"><span class="room-brand__verb">${ROOM_OFFER}</span> · <span class="room-brand__go">askone.org <span aria-hidden="true">↗</span></span></span>`,
    );
    expect(demoPage.split(ROOM_OFFER).length - 1).toBe(1);
    expect(demoPage).toContain("utm_source=demo");
    expect(demoPage).not.toContain("utm_source=room");
  });

  it("leaves every other state with the ordinary offer and no demo disclosure", () => {
    const closed = page({ demo: true, room: { ...room, status: "closed", closedOn: "2026-09-21" } });
    const ordinaryPages = [
      page(),
      closed,
      page({ demo: true, room: { ...room, status: "prepared" } }),
      page({ demo: true, banned: true }),
    ];
    for (const ordinary of ordinaryPages) {
      expect(ordinary).toContain(ROOM_OFFER);
      expect(ordinary).toContain("room-brand__offer");
      expect(ordinary).toContain("utm_source=room");
      expect(ordinary).not.toContain("Like what you see?");
      expect(ordinary).not.toContain("This demo resets every few hours.");
      expect(ordinary).not.toContain("utm_source=demo");
    }
    // The closed case is named separately because it used to keep the demo
    // hook: the reset job returns early once the room closes.
    expect(closed.split(ROOM_OFFER).length - 1).toBe(1);

    // Cookies-off is a client-only branch and cannot be reached by static
    // rendering. Pin its Screen call, so it cannot start forwarding the demo
    // flag while the rendered checks above all remain green.
    const source = readFileSync(new URL("../../src/components/screens/RoomPage.tsx", import.meta.url), "utf8");
    const cookieBranch = source.match(/if \(open && !cookiesOn\) \{([\s\S]*?)\r?\n  \}\r?\n\r?\n  return \(/)?.[1];
    expect(cookieBranch, "the cookies-off branch remains explicit").toBeDefined();
    expect(cookieBranch).toContain("<Screen participant compact={embed} meeting={embed} logoKey={room.logoKey}>");
    expect(cookieBranch).not.toContain("demo=");
  });

  it("still disappears entirely once that room is branded", () => {
    expect(render({ demo: true, logoKey: "logo.png" })).toBe("");
    const branded = page({ demo: true, room: { ...room, logoKey: "logo.png" } });
    expect(branded).toContain('alt="Organization logo"');
    expect(branded).not.toContain(ROOM_OFFER);
    expect(branded).not.toContain("Like what you see?");
    expect(branded).not.toContain("This demo resets every few hours.");
  });
});

describe("the room footer's offer", () => {
  const render = (props: Parameters<typeof RoomBrand>[0]) => renderToStaticMarkup(createElement(RoomBrand, props));

  it("is a link to the landing that opens in a new tab", () => {
    // The new tab is the requirement, not a nicety: a visitor part-way through
    // typing a question must not lose the room to read about us. The deleted
    // banner pinned this for the demo too; retain that claim on both footers.
    for (const demo of [false, true]) {
      const html = render({ demo });
      expect(html).toMatch(/<a [^>]*target="_blank"[^>]*>/);
      expect(html).toContain('rel="noopener noreferrer"');
      expect(html).toContain(`href="/?utm_source=${demo ? "demo" : "room"}&amp;utm_medium=participant&amp;utm_campaign=loop"`);
      expect(html).toContain(ROOM_OFFER);
    }
  });

  it("shows the admin the same offer without being the link", () => {
    // The preview sits in the organization's logo panel. It must look identical
    // — same classes, same words — and must not be clickable, because every
    // click on the real slot is counted and a host reading their own settings
    // is not an acquisition.
    const preview = render({ preview: true });
    expect(preview).toContain(ROOM_OFFER);
    expect(preview).toContain("room-brand__offer");
    expect(preview).not.toContain("<a ");
    expect(preview).not.toContain("utm_source");
  });

  it("is text inside a Zoom or Meet panel, whose webview cannot open the tab", () => {
    // Backlog 16 (owner, `2026-10-07`): the meeting audience view keeps the
    // slot and its words, as the wall does, with no anchor, no arrow promising
    // a new tab and no counted click. Read through the composed room screen
    // too, so RoomPage forwarding the flag is what is pinned, not only the
    // component; the demo flag must not bring its link back inside a meeting.
    const meeting = render({ meeting: true });
    for (const html of [meeting, page({ embed: true }), page({ demo: true, embed: true })]) {
      expect(html).toContain(ROOM_OFFER);
      expect(html).toContain('class="room-brand room-brand--cta"');
      expect(html).toContain('<span class="room-brand__address">askone.org</span>');
      expect(html).not.toContain("utm_source");
      expect(html).not.toContain("↗");
      expect(html).not.toMatch(/<a [^>]*class="room-brand__offer"/);
    }
    expect(meeting).not.toContain("<a ");
    // The ordinary browser keeps the counted new-tab link.
    expect(page()).toMatch(/<a class="room-brand__offer" href="\/\?utm_source=room[^"]*" target="_blank"/);
    // The meeting picker is the other screen with the slot: it says so too.
    const picker = readFileSync(new URL("../../src/components/screens/EmbedSession.tsx", import.meta.url), "utf8");
    expect(picker).toContain("<Screen compact meeting participant={!stage && !code}>");
  });

  it("offers the address as text on the wall, which has nothing to tap", () => {
    const wall = render({ wall: true });
    expect(wall).toContain(ROOM_OFFER);
    expect(wall).not.toContain("<a ");
  });

  it("disappears entirely once the room is branded", () => {
    // Paying for branding is what removes our line, and the mutual exclusion
    // lives in the components rather than at the call sites so no surface can
    // show both (`RoomBrand` / `RoomLogo`).
    for (const wall of [false, true]) expect(render({ logoKey: "logo.png", wall })).toBe("");
  });
});

describe("one wording for the three surfaces that carry it", () => {
  const kit = parse(readFileSync(new URL("../../design/kit.css", import.meta.url), "utf8"));

  it("sells the absence of the line in the words the line actually says", () => {
    // The K1 receipt: moving the paid logo made four sentences false and the
    // fourth was this one, because a marketing string is the surface no test
    // pins. It is pinned now — the summary quotes the constant, so a reworded
    // offer moves this sentence with it instead of leaving a paying customer
    // looking for a line that no longer reads that way.
    expect(renderToStaticMarkup(createElement(PlanSummary))).toContain(ROOM_OFFER);
  });

  it("keeps the demo and ordinary copy in the same top-edged footer slot", () => {
    // The former banner needed its own gutter because it was a separate card.
    // The disclosure now belongs to the existing acquisition footer, and both
    // variants must keep that one outer class so the hairline and spacing do
    // not jump when an ordinary room happens to be the configured demo.
    for (const html of [
      renderToStaticMarkup(createElement(RoomBrand, {})),
      renderToStaticMarkup(createElement(RoomBrand, { demo: true })),
    ]) expect(html).toContain('class="room-brand room-brand--cta"');

    let top: string | null = null;
    kit.walkRules(".room-brand--cta", rule => {
      rule.walkDecls("border-top", declaration => { top = declaration.value; });
    });
    expect(top).toBe("1px solid var(--line)");
  });
});
