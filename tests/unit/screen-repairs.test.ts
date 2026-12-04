import { createElement, isValidElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

// Real kit/editor markup; router and mutation adapters are inert. Browser specs
// cover clicks, computed appearance and layout rather than treating SSR as CSS.
vi.mock("@/app/actions", () => ({}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {} }) }));
import { Screen, Survey } from "@/components/kit";
import { ProjectorScreen, WALL_EMPTY_TITLE } from "@/components/screens/ProjectorScreen";
import { SurveyEditor } from "@/components/screens/SurveyEditor";
import { SurveysPanel } from "@/components/screens/SurveysPanel";
import type { Survey as SurveyData } from "@/lib/surveys";
import type { PublicRoom, Question } from "@/lib/rooms";
import { ROOM_OFFER } from "@/components/kit/RoomBrand";
import { UNKNOWABLE_OF_A_FILTERED_FEED } from "../support/claims";

const survey: SurveyData = { kind: "choice", correctOptionId: null,
  id: "survey-a", question: "What next?", mode: "single", status: "draft", resultsPublic: false,
  position: 1, respondents: 0, options: [
    { id: "a", label: "Design", position: 1, count: 0 },
    { id: "b", label: "Delivery", position: 2, count: 0 },
  ],
};

describe("shared screen footer", () => {
  /* `Foot` reads the support address once at module scope, so changing it means
     re-importing the kit rather than stubbing around a live binding. Both
     branches are rendered because both ship: the address was unset on production
     until `2026-09-22` and is still unset in development, and a `mailto:` to
     nowhere is worse than no contact at all. Asserting whichever one the ambient
     environment happens to produce is the harness-default trap
     at the unit layer: it would pass on one machine and fail on the next with
     nobody having edited a test. */
  const renderFooter = async (email: string, props: Record<string, unknown>) => {
    vi.resetModules();
    vi.stubEnv("NEXT_PUBLIC_LEGAL_CONTACT_EMAIL", email);
    const kit = await import("@/components/kit");
    return renderToStaticMarkup(createElement(kit.Screen, { ...props, children: "Screen content" } as never));
  };

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it("links /support whether or not a mailbox is configured: the page itself falls back to the postal address", async () => {
    for (const email of ["", "support@example.test"]) {
      const html = await renderFooter(email, {});
      expect(html.match(/<footer\b/g)).toHaveLength(1);
      const support = html.match(/<a\b([^>]*)>Support<\/a>/)?.[1] ?? "";
      expect(support).toContain('href="/support"');
      expect(support).toContain('target="_blank"');
      expect(support).toContain('rel="noopener noreferrer"');
      expect(html).not.toContain("mailto:");
    }
  });

  it.each([false, true])("includes one footer and new-tab links with participant=%s", async participant => {
    const html = await renderFooter("support@example.test", { participant });
    expect(html.match(/<footer\b/g)).toHaveLength(1);
    // The inner group is `[\s\S]*?`, not `[^<]+`: the acquisition link wraps two
    // spans, and a text-only capture would stop matching it — silently dropping
    // it from `links`, so the new-tab loop below would go on passing while no
    // longer covering the one link the owner asked to open in a new tab.
    // Tags become a space so the comparison reads the label the way an
    // accessible name does, rather than gluing "free" onto "askone.org".
    const links = [...html.matchAll(/<a\b([^>]+)>([\s\S]*?)<\/a>/g)];
    const label = (inner: string) => inner.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
    expect(links.map(match => label(match[2]))).toEqual([...(participant ? ["Create your own room — free askone.org ↗"] : []), "Pricing", "Docs", "Terms of Use", "Privacy", "Status", "Support"]);
    for (const [, attributes, inner] of links) {
      expect(attributes).toContain('target="_blank"');
      expect(attributes).toContain('rel="noopener noreferrer"');
    }
    expect(html).toContain(`© ${new Date().getFullYear()} HURYN Sp. z o.o. · Essential cookies only`);
    if (participant) expect(html).toMatch(/class="screen__content">Screen content<span[\s\S]*<\/span><footer[\s\S]*<\/footer><\/div><\/div>$/);
  });

  it("omits the footer only for the projector", () => {
    const html = renderToStaticMarkup(createElement(Screen, { projector: true, children: "Wall" }));
    expect(html).not.toContain("<footer");
    expect(html).not.toContain("Privacy");
  });
});

describe("survey rendering repairs", () => {
  it.each(["single", "multiple"] as const)("names each %s result with votes and percentage once, independent of its visible count", mode => {
    // This unit checks the explicit markup contract, not a browser accessibility
    // tree. Names and exposed text must not duplicate the count; an aria-hidden
    // ancestor must not erase it. Browser coverage reads the actual ARIA snapshot.
    const exposedText = (node: ReactNode): string => {
      if (Array.isArray(node)) return node.map(exposedText).join("");
      if (!isValidElement<{ children?: ReactNode; "aria-hidden"?: boolean | "true" | "false"; "aria-label"?: string }>(node)) {
        return typeof node === "string" || typeof node === "number" ? String(node) : "";
      }
      if (node.props["aria-hidden"] === true || node.props["aria-hidden"] === "true") return "";
      return (node.props["aria-label"] ?? "") + exposedText(node.props.children);
    };
    for (const count of [0, 1, 25]) {
      const tree = Survey({ ...survey, mode, status: "closed", respondents: 25,
        options: [{ id: "a", label: "Design", position: 1, count }] });
      const expected = `${count} ${count === 1 ? "vote" : "votes"}, ${Math.round(count / 25 * 100)}%`;
      expect(exposedText(tree).split(expected)).toHaveLength(2);
      const html = renderToStaticMarkup(tree);
      expect(html).toContain(`role="img" aria-label="${expected}"`);
      // The numeric display may lose votes on a phone without removing them
      // from the result graphic's accessible name or reading them twice.
      expect(html).toMatch(/class="survey__count" aria-hidden="true"><span class="survey__votes">/);
      expect(html).toMatch(/class="meter__track survey__bar" aria-hidden="true"><i[^>]*><\/i><\/div><span class="survey__count"/);
    }
  });

  it.each(["draft", "live", "closed"] as const)("shows real zero results only after launching: %s", status => {
    const html = renderToStaticMarkup(createElement(Survey, { ...survey, status }));
    expect(html).toContain("Design");
    expect(html).toContain("Delivery");
    for (const part of ["survey__count", "survey__bar", "survey__summary", "0 votes, 0%", "0 answered"]) {
      expect(html.includes(part), part).toBe(status !== "draft");
    }
  });

  it.each(["single", "multiple"] as const)("keeps %s percentage endpoints truthful and fills proportional to actual votes", mode => {
    // Both sides of the old round-to-zero/full edge, exact boundaries, ordinary
    // rounding and a genuinely empty denominator. Labels may round; bars do not.
    for (const [count, respondents, label, name] of [
      [0, 0, "0%", "0%"], [0, 1000, "0%", "0%"],
      [1, 1000, "<1%", "less than 1%"], [4, 1000, "<1%", "less than 1%"],
      [5, 1000, "<1%", "less than 1%"], [9, 1000, "<1%", "less than 1%"],
      [10, 1000, "1%", "1%"], [15, 1000, "2%", "2%"],
      [990, 1000, "99%", "99%"], [991, 1000, ">99%", "more than 99%"],
      [994, 1000, ">99%", "more than 99%"], [995, 1000, ">99%", "more than 99%"],
      [999, 1000, ">99%", "more than 99%"], [1000, 1000, "100%", "100%"],
    ] as const) {
      const html = renderToStaticMarkup(createElement(Survey, { ...survey, mode, status: "closed", respondents,
        options: [{ id: "a", label: "Design", position: 1, count }] }));
      expect(html, `${count}/${respondents}`).toContain(`aria-label="${count} ${count === 1 ? "vote" : "votes"}, ${name}"`);
      expect(html).toContain(`</span>${label.replace("<", "&lt;").replace(">", "&gt;")}</span>`);
      expect(label.length, "every phone percentage fits the four-character column").toBeLessThanOrEqual(4);
      const width = Number(html.match(/class="meter__fill" style="width:([^%]+)%"/)?.[1]);
      expect(width).toBeCloseTo(respondents ? count / respondents * 100 : 0, 10);
      if (count > 0 && count < respondents) {
        expect(width).toBeGreaterThan(0);
        expect(width).toBeLessThan(100);
      }
    }
  });

  it.each([false, true])("explains the multiple-choice denominator once beside the answered total (large=%s)", large => {
    const props = { ...survey, status: "closed" as const, respondents: 25, large,
      options: [{ id: "a", label: "Design", position: 1, count: 25 },
        { id: "b", label: "Delivery", position: 2, count: 1 }] };
    const html = renderToStaticMarkup(createElement(Survey, { ...props, mode: "multiple" }));
    expect(html.match(/of respondents/g)).toHaveLength(1);
    expect(html).toContain('class="survey__summary">25 answered · Percentages are of respondents</p>');
    expect(renderToStaticMarkup(createElement(Survey, { ...props, mode: "single" }))).not.toContain("of respondents");
  });

  it("renders both survey modes as pressed segments and icon-only option removal", () => {
    const html = renderToStaticMarkup(createElement(SurveyEditor, { code: "ABC123", done: () => {},
      initial: { kind: "choice", correctOption: null, question: "Next?", mode: "multiple", resultsPublic: false, options: ["A", "B", "C"] } }));
    expect(html).not.toContain("<select");
    expect(html).toContain('class="tabs tabs--segmented" role="group" aria-label="Survey mode"');
    expect(html).toMatch(/aria-pressed="false"[^>]*>Single choice/);
    expect(html).toMatch(/aria-pressed="true"[^>]*>Multiple choice/);
    const removals = [...html.matchAll(/<button([^>]*aria-label="Remove option (\d)"[^>]*)>([\s\S]*?)<\/button>/g)];
    expect(removals).toHaveLength(3);
    for (const [, attributes, , content] of removals) {
      expect(attributes).toContain("mono-action--icon");
      expect(content).toContain("<svg");
      expect(content).not.toContain("Remove option");
    }
  });

  it("gives Edit the ghost treatment beside Launch and keeps Duplicate out of the row", () => {
    const draft = renderToStaticMarkup(createElement(SurveysPanel, { code: "ABC123", roomStatus: "open", surveys: [survey] }));
    expect(draft).toMatch(/class="btn btn--ghost btn--tap"[^>]*>Edit<\/button>/);
    expect(draft).toMatch(/class="btn btn--primary btn--tap"[^>]*>Launch<\/button>/);
    const closed = renderToStaticMarkup(createElement(SurveysPanel, { code: "ABC123", roomStatus: "open", surveys: [{ ...survey, status: "closed" }] }));
    expect(closed).toContain('aria-label="More actions"');
    // Native popovers retain their contents in the DOM while closed. Assert
    // the disclosure boundary, not absence of a browser-hidden text node.
    const popover = closed.match(/<div\b[^>]*\bpopover="auto"[^>]*>([\s\S]*?)<\/div>/);
    expect(popover).not.toBeNull();
    expect(popover![1]).toContain("Duplicate as a draft in this room");
    expect(closed.replace(popover![0], "")).not.toContain("Duplicate");
    expect(closed).toContain('aria-expanded="false"');
  });

  it("keeps Launch available on every draft while another survey is live", () => {
    const html = renderToStaticMarkup(createElement(SurveysPanel, { code: "ABC123", roomStatus: "open", surveys: [
      { ...survey, id: "survey-live", status: "live" },
      { ...survey, id: "survey-draft", question: "Launch this too", position: 2 },
    ] }));
    const draft = html.slice(html.indexOf("Launch this too"));
    expect(draft).toMatch(/class="btn btn--primary btn--tap"[^>]*>Launch<\/button>/);
    expect(draft).not.toContain("Close the live survey first");
    expect(draft).not.toMatch(/title="[^"]*live survey/);
  });
});

describe("the wall wears its customer's logo, not only when it is idle", () => {
  /* Owner decision, `2026-09-20`: the paid logo is letterhead and belongs above
     the room's name, on the audience's phone and on the wall alike. On the wall
     that also repairs a gap — the brand used to ride the two slots that render
     only on an *empty* or a *closed* wall, so a paying customer's logo was
     absent for the whole of a talk that had questions on it, which is the only
     time anybody looks at the wall. So the state asserted here is the busy one.

     Anchored on the letterhead's class, never on the logo URL: React emits a
     <link rel="preload" as="image" href="/logos/..."> at the top of the
     document, and an index of the URL finds that hint instead of the image. */
  const room: PublicRoom = { code: "ABC123", name: "Design review", status: "open", closedOn: null,
    moderated: false, startsAt: null, startsTz: null, here: 4, cap: 100, questionCount: 1, openFor: "5 min",
    logoKey: "logo-key-1" };
  const code = { url: "https://askone.example/r/ABC123", path: "", size: 21, quiet: 4, png: "" };
  const questions: Question[] = [{ id: "q1", text: "What is next?", votes: 2, status: "approved",
    pinned: false, mine: false, voted: false, answer: null, answeredAt: null, byName: null,
    createdAt: "2026-09-20T10:00:00Z", participantId: null }];

  it("puts the logo above the room name while questions are on the wall, and drops our line", () => {
    const html = renderToStaticMarkup(createElement(ProjectorScreen, { room, questions, surveys: [], code }));
    const logo = html.indexOf("room-brand--head");
    const name = html.indexOf("Design review");
    expect(logo, "the wall must carry the letterhead in its busy state").toBeGreaterThan(-1);
    expect(html).toContain('<img src="/logos/logo-key-1"');
    expect(logo, "the logo must come before the room's name").toBeLessThan(name);
    // Paying is what removes our line; a branded wall must never show both.
    expect(html).not.toContain(ROOM_OFFER);
  });

  it("keeps our line on an unbranded wall and adds no letterhead", () => {
    const html = renderToStaticMarkup(createElement(ProjectorScreen,
      { room: { ...room, logoKey: null }, questions: [], surveys: [], code }));
    expect(html).not.toContain("room-brand--head");
    expect(html).toContain(ROOM_OFFER);
  });
});

describe("a closed room stops asking for questions", () => {
  // Round 11, finding 1: stage B gated the member console's empty queue on
  // `closed` and left the audience and the projector inviting questions into a
  // room that takes none — the phone beside a disabled Ask box, the wall behind
  // a speaker telling a room that cannot join to scan and ask.
  const room: PublicRoom = { code: "ABC123", name: "Closed room", status: "closed", closedOn: "16 September 2026",
    moderated: false, startsAt: null, startsTz: null, here: 0, cap: 100, questionCount: 0, openFor: null };
  const code = { url: "https://askone.example/r/ABC123", path: "", size: 21, quiet: 4, png: "" };

  it("tells the projector's wall it is closed instead of asking for a scan", () => {
    const html = renderToStaticMarkup(createElement(ProjectorScreen, { room, questions: [], surveys: [], code }));
    // Call 2 (owner, `2026-11-07`): closed is said first, in the main column,
    // at the wall's size, and the code stops offering a join: unlit, no QR.
    expect(html).toContain('<p class="projector__ended-title">This Q&amp;A has ended</p>');
    expect(html).toContain('<p class="projector__ended-lede">The queue is empty.</p>');
    expect(html.indexOf("projector__ended")).toBeLessThan(html.indexOf("projector__side"));
    expect(html).toContain('class="projector projector--ended"');
    expect(html).toContain("marquee--unlit marquee--ended");
    expect(html).not.toContain('class="qr');
    expect(html).not.toContain("This room is closed");
    expect(html).not.toContain(WALL_EMPTY_TITLE);
    // The address stays, readable, because the Q&A is still there to read.
    expect(html).toContain('<span class="projector__url"');
    expect(html).toContain("askone.example/r/ABC123");
  });

  it("says the questions stay readable where some are on the closed wall", () => {
    const html = renderToStaticMarkup(createElement(ProjectorScreen, { room: { ...room, questionCount: 1 }, questions: [{
      id: "q1", text: "Still readable?", status: "approved", pinned: false,
      votes: 3, byName: null, mine: false, voted: false, createdAt: "2026-09-17T10:00:00.000Z",
    } as Question], surveys: [], code }));
    expect(html).toContain("The questions stay readable at the address under the code.");
    expect(html).toContain("Still readable?");
  });

  it("says what the queue holds, never what the room's history was", () => {
    // A moderated room whose questions were never approved shows an empty public
    // feed to everyone except their own askers — so neither state's empty
    // line can say nothing was asked, because the screen does not know, and
    // design stage D made the closed one able to contradict itself: the host can
    // turn moderation off on a closed room and publish the questions the line
    // said did not exist.
    // The object is shared with the browser suite and carries its own history
    // (`tests/support/claims.ts`). What it gained after this round's sweep is
    // the second family: an invitation that promises the reader's question will
    // be the *first* makes the same claim the title used to, and the open wall
    // was making it here — past a regex that was already being run
    // against this very state.
    for (const status of ["closed", "open"] as const) {
      const html = renderToStaticMarkup(createElement(ProjectorScreen, {
        room: { ...room, status, moderated: true, closedOn: status === "closed" ? room.closedOn : null },
        questions: [], surveys: [], code }));
      expect(html).not.toMatch(UNKNOWABLE_OF_A_FILTERED_FEED);
    }
  });

  it("still invites a question while the room is open, and says where questions will land", () => {
    const html = renderToStaticMarkup(createElement(ProjectorScreen, {
      room: { ...room, status: "open", closedOn: null }, questions: [], surveys: [], code }));
    expect(html).toContain(WALL_EMPTY_TITLE);
    expect(html).toContain("Scan the code");
    expect(html).not.toContain("This Q&amp;A has ended");
    expect(html).not.toContain("projector--ended");
    expect(html).toContain('class="qr');
  });

  it("puts the offer in the wall's footer, after the empty state, never under the room's name (L2)", () => {
    const html = renderToStaticMarkup(createElement(ProjectorScreen, {
      room: { ...room, status: "open", closedOn: null }, questions: [], surveys: [], code }));
    const base = html.indexOf("projector__base");
    expect(base).toBeGreaterThan(-1);
    expect(html.indexOf(ROOM_OFFER)).toBeGreaterThan(base);
    expect(html.indexOf(ROOM_OFFER)).toBeGreaterThan(html.indexOf(WALL_EMPTY_TITLE));
    // A closed wall carries it in the same footer, and its side keeps only its status.
    const closed = renderToStaticMarkup(createElement(ProjectorScreen, { room, questions: [], surveys: [], code }));
    expect(closed.indexOf(ROOM_OFFER)).toBeGreaterThan(closed.indexOf("projector__base"));
    expect(closed.match(new RegExp(ROOM_OFFER, "g"))).toHaveLength(1);
  });

  it("says questions are reviewed only where they are: an open, moderated room", () => {
    const note = "Questions are reviewed before they appear";
    const render = (over: Partial<PublicRoom>) => renderToStaticMarkup(createElement(ProjectorScreen, {
      room: { ...room, status: "open", closedOn: null, ...over }, questions: [], surveys: [], code }));
    expect(render({ moderated: true })).toContain(note);
    expect(render({ moderated: false })).not.toContain(note);
    expect(render({ moderated: true, status: "closed", closedOn: room.closedOn })).not.toContain(note);
  });
});

describe("the wall says only what it can back up", () => {
  // Both of these were found by *reading* the exploratory sweep rather than by
  // any assertion — the testing policy, "running it is not the pass". Every
  // browser suite was green: one asserted the empty sentence was visible and
  // none of them asked what it was dressed as.
  const room: PublicRoom = { code: "ABC123", name: "A room", status: "closed", closedOn: "17 September 2026",
    moderated: false, startsAt: null, startsTz: null, here: 0, cap: 100, questionCount: 0, openFor: null };
  const code = { url: "https://askone.example/r/ABC123", path: "", size: 21, quiet: 4, png: "" };
  const wall = (over: Partial<PublicRoom> = {}, questions: Question[] = []) =>
    renderToStaticMarkup(createElement(ProjectorScreen, { room: { ...room, ...over }, questions, surveys: [], code }));

  it.each(["closed", "open"] as const)("does not number or score its empty state (%s)", status => {
    // The claim, not the markup: nothing that says the queue is empty may also
    // carry a rank or a vote count. Asserted as the *absence of the chrome*
    // anywhere on the screen, because the defect was a real `ProjectorQuestion`
    // holding rank `01` and `0` votes — a sentence about there being no
    // questions, displayed as a question that nobody voted for.
    const html = wall({ status, closedOn: status === "closed" ? room.closedOn : null });
    expect(html).toContain(status === "open" ? WALL_EMPTY_TITLE : "queue is empty");
    expect(html).not.toContain("projector__rank");
    expect(html).not.toContain("projector__votes");
    expect(html).not.toMatch(/>01</);
  });

  it("still ranks and scores real questions", () => {
    // The other side of it: the assertion above must fail if someone deletes
    // the list rather than the empty state's chrome.
    const html = wall({ status: "open", closedOn: null, questionCount: 1 }, [{
      id: "q1", text: "Does the list still rank?", status: "approved", pinned: false,
      votes: 7, byName: null, mine: false, voted: false, createdAt: "2026-09-17T10:00:00.000Z",
    } as Question]);
    expect(html).toContain("projector__rank");
    expect(html).toContain("projector__votes");
    expect(html).toMatch(/>7</);
  });

  it("offers a join only where one is on offer", () => {
    // Stage B removed this block from the *closed console* and left the wall
    // captioning the same code "Join code", three lines above its own footer
    // reading "This room is closed". The code and its QR stay — closing stops
    // participation, not the link — so it is the promise that had to
    // go, not the block. Prepared keeps the offer: it admits nobody yet, and a
    // code saved now to use later is exactly a join code.
    expect(wall()).not.toContain("Join code");
    // The replacement is the closed **console**'s own wording for the same
    // link, so the two surfaces describe one room in one set of words.
    expect(wall()).toContain("Read the Q&amp;A");
    for (const status of ["open", "prepared"] as const) {
      expect(wall({ status, closedOn: null })).toContain("Join code");
    }
  });

  it("gives the QR an accessible name that holds in every room state that shows one", () => {
    // A screen reader gets this name *instead of* the caption above it, so it
    // cannot be the one that varies with the room.
    for (const status of ["open", "prepared"] as const) {
      expect(wall({ status, closedOn: null })).toContain(`aria-label="QR code for ${code.url}"`);
    }
    // A closed room admits nobody, so its wall offers no scan (call 2).
    expect(wall()).not.toContain("QR code for");
  });
});
