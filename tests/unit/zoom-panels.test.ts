import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { ZoomHostPanel as PanelData } from "@/lib/zoom-host";

vi.mock("@/app/actions", () => ({}));
vi.mock("@/app/embed/zoom/actions", () => ({ closeZoom: vi.fn(), issueZoomKeep: vi.fn(), moderateZoom: vi.fn(), startZoom: vi.fn(), issueZoomHostLink: vi.fn(),
  zoomCreateSurvey: vi.fn(), zoomUpdateSurvey: vi.fn(), zoomSetSurveyResultsPublic: vi.fn(), zoomHideSurveyText: vi.fn(),
  zoomLaunchSurvey: vi.fn(), zoomCloseSurvey: vi.fn(), zoomDeleteSurvey: vi.fn() }));
// The panel reads the address for Meet's `meet_sdk` (L13 review 1); a test sets `search.value`.
const search = vi.hoisted(() => ({ value: "" }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  useSearchParams: () => new URLSearchParams(search.value) }));
vi.mock("@/components/screens/EmbedSession", () => ({
  EmbedPresentButton: () => createElement("button", null, "Present the wall"),
  EmbedPickerForm: () => createElement("input", { "aria-label": "Room code or link" }),
}));
import { ZoomHostPanel, ZoomStartPanel } from "@/components/screens/ZoomHostPanel";
import { ZOOM_KEEP_ACTION } from "@/lib/zoom-policy";
import { MEETING_PAGES } from "@/components/screens/MeetingLegal";
import type { Survey } from "@/lib/surveys";

// Actual kit/plain-text rendering. No browser geometry, dialog focus, SDK or
// action is claimed by SSR; real browser journeys exercise those boundaries.
const panel: PanelData = {
  room: { id: "49a02e75-1a28-4fcd-a07d-83e0be2a6c7b", code: "ABC234", name: "Q&A, 14:05", status: "open", questionCount: 1 },
  waitingCount: 1, waiting: [{ id: "9fe17811-e1a8-4ca1-8f99-4de3e4bef936", text: "<script>held</script>", byName: "<img src=x>" }],
};
const origin = "https://askone.test";
/** The sign-up page as the panel prints it: its lead, then the address as one unbreakable token. */
const SIGN_UP_TEXT = `${MEETING_PAGES.signUp.lead} <span class="address">askone.test${MEETING_PAGES.signUp.path}</span>`;
const closedPanel: PanelData = { ...panel, room: { ...panel.room, status: "closed" } };
const host = (props: { panel?: PanelData; vendor?: "zoom" | "meet"; surveys?: Survey[] } = {}) =>
  renderToStaticMarkup(createElement(ZoomHostPanel, { panel, surveys: [], origin, ...props }));
const start = (props: { openRoom: PanelData["room"] | null; roomCount: number }) =>
  renderToStaticMarkup(createElement(ZoomStartPanel, { ...props, origin }));
/** The opening tag of the one element whose text is `label`, by tag name. */
const tagFor = (html: string, tag: "a" | "button", label: string) => {
  const found = [...html.matchAll(new RegExp(`<${tag}\\b([^>]*)>((?:(?!</${tag}>)[\\s\\S])*)</${tag}>`, "g"))]
    .filter(([, , inner]) => inner.replace(/<[^>]+>/g, "").replace(/&amp;/g, "&").trim() === label);
  expect(found, `exactly one <${tag}> reading ${label}`).toHaveLength(1);
  return found[0][1];
};
/** Everything before the confirmation dialog: the panels a host sees at rest. */
const atRest = (html: string) => html.slice(0, html.indexOf("<dialog"));

describe("the anonymous host screen", () => {
  it("places the complete consent with Start and keeps legal links outside the panel", () => {
    const html = start({ openRoom: null, roomCount: 0 });
    for (const claim of ["Start Q&amp;A", "scrambled form of your Zoom ID", "next meeting", "7 days after they close", "By starting, you accept"]) expect(html).toContain(claim);
    // The owner's emphasis: the promise sits in the intro, bold, before the button.
    expect(html.indexOf("<strong>No account needed.</strong>")).toBeGreaterThan(-1);
    expect(html.indexOf("<strong>No account needed.</strong>")).toBeLessThan(html.indexOf("Start Q&amp;A</"));
    // No rooms yet, so nothing to carry: the sign-up page as an address to
    // read, and no keep action. Not a link: Zoom's webview opens no new tab,
    // so "Sign up for AskOne ↗" did nothing there (owner, 2026-10-06).
    expect(html).toContain(SIGN_UP_TEXT);
    expect(html).not.toContain('href="/sign-up"');
    expect(html).not.toContain(ZOOM_KEEP_ACTION);
    expect(html).not.toContain(MEETING_PAGES.console.lead);
    // The consent sentence keeps its Terms and Privacy Policy links, in new
    // tabs; the footer under it shows the two addresses as text instead.
    const legal = [...html.matchAll(/<a\b([^>]*href="\/(?:terms|privacy)"[^>]*)>([^<]*)</g)];
    expect(legal.map(([, , text]) => text)).toEqual(["Terms", "Privacy Policy"]);
    for (const [, attributes] of legal) { expect(attributes).toContain('target="_blank"'); expect(attributes).toContain("noopener"); }
    expect(html).toContain("Room code or link");
    expect(html).toContain('<span class="address">Privacy: askone.test/privacy</span> · <span class="address">Terms: askone.test/terms</span>');
  });
  it("shows the panel's Privacy and Terms as addresses to read, never links Zoom cannot open (owner, 2026-10-06)", () => {
    for (const html of [host(), host({ panel: closedPanel }), host({ vendor: "meet" })]) {
      expect(html).toContain('<span class="address">Privacy: askone.test/privacy</span> · <span class="address">Terms: askone.test/terms</span>');
      expect(html).not.toMatch(/href="\/(?:privacy|terms)"/);
      expect(html).not.toContain("Privacy ↗");
    }
  });
  it("offers the already-open room without needing a new start", () => {
    const html = start({ openRoom: panel.room, roomCount: 1 });
    expect(html).toContain('href="/embed/zoom?code=ABC234"'); expect(html).toContain("Return to Q&amp;A, 14:05");
  });
  it("offers Keep from a later meeting with only closed rooms, but not from an empty workspace", () => {
    const html = start({ openRoom: null, roomCount: 2 });
    expect(html).toContain(ZOOM_KEEP_ACTION); expect(html.replace(/<[^>]+>/g, "")).toContain("2 rooms available to keep");
    expect(html).not.toContain("Return to");
    // Where rooms exist, the only way to sign up from the panel is the one
    // that carries them: no bare sign-up address beside the keep action.
    expect(html).not.toContain(MEETING_PAGES.signUp.lead);
    expect(html).not.toContain('href="/sign-up"');
    const empty = start({ openRoom: null, roomCount: 0 });
    expect(empty).not.toContain(ZOOM_KEEP_ACTION);
    // The absence above reads the same words the empty start screen renders.
    expect(empty).toContain(SIGN_UP_TEXT);
  });
  it("escapes waiting questions and names and restricts their controls to Approve/Hide", () => {
    const html = host();
    expect(html).toContain("&lt;script&gt;held&lt;/script&gt;"); expect(html).toContain("&lt;img src=x&gt;");
    expect(html).not.toContain("<script>"); expect(html).not.toContain("<img src=x>");
    const row = /<div class="qrow__actions">([\s\S]*?)<\/div>/.exec(html)![1];
    expect([...row.matchAll(/<button\b[^>]*aria-label="([^"]+)"/g)].map(m => m[1].split(":")[0])).toEqual(["Approve", "Hide"]);
    expect(html).not.toMatch(/>(?:Ban|Pin|Comment|Recover)<\/button>/);
  });
  it("keeps closed rooms recoverable through Keep without offering presentation or another close", () => {
    const html = host({ panel: closedPanel });
    expect(html).toContain(ZOOM_KEEP_ACTION); expect(html).not.toContain("Present the wall"); expect(html).not.toContain("Close room");
    expect(html).not.toContain('href="/sign-up"'); expect(html).not.toContain(MEETING_PAGES.signUp.lead);
    // Keep stays, as the secondary action: the closed room's one primary is
    // the way back to the start screen (owner, 2026-10-06).
    expect(tagFor(html, "button", ZOOM_KEEP_ACTION)).toContain('class="btn btn--ghost"');
  });
  it("gives a closed room an obvious way back to the start screen (owner, 2026-10-06)", () => {
    // The only route to the start screen once a room is closed was a plain
    // Change room link; someone trying AskOne without leaving the meeting saw
    // only signing in to keep. Zoom's start screen for a host is `?choose=1`;
    // Meet's is plain `/embed/meet` (`choose=1` there hides Google sign-in),
    // keeping `meet_sdk` when the add-on put it on the address (L13 review 1).
    for (const [vendor, href] of [["zoom", "/embed/zoom?choose=1"], ["meet", "/embed/meet"]] as const) {
      const html = host({ panel: closedPanel, vendor });
      const start = tagFor(html, "a", "Start a new Q&A");
      expect(start).toContain(`href="${href}"`);
      expect(start).toContain("btn--primary");
      expect(html.match(/btn--primary/g)).toHaveLength(1);
      // Folded in, not duplicated: Change room had the same destination.
      expect(html).not.toContain(">Change room<");
    }
    // An open room keeps Change room, which is how a host reaches the start
    // screen's replace-with-confirmation flow, and offers no Start a new Q&A.
    const open = host();
    expect(tagFor(open, "a", "Change room")).toContain('href="/embed/zoom?choose=1"');
    expect(open).not.toContain("Start a new Q&amp;A</a>");
  });
  it("shows the join link as text with the console's copy control, never a link Zoom cannot open (owner, 2026-10-06)", () => {
    for (const status of ["open", "closed"] as const) {
      const html = host({ panel: { ...panel, room: { ...panel.room, status } } });
      expect(html).not.toContain("Open audience link");
      expect(html).not.toContain('href="/r/ABC234"');
      expect(html).not.toContain(`href="${origin}/r/ABC234"`);
      // The address is a token, scheme dropped as the console prints it, with
      // the console's icon-only copy beside it, named for this link.
      expect(html).toMatch(/<div class="copy-link" role="group" aria-label="Join link"><span class="address">askone\.test\/r\/ABC234<\/span><button class="mono-action mono-action--icon"[^>]*aria-label="Copy join link"/);
      // No QR here yet (owner).
      expect(html).not.toMatch(/class="qr\b/);
    }
  });
  it("puts Close room with the room's own controls, in the destructive tier, and the same in its confirmation", () => {
    const html = host();
    const rest = atRest(html);
    // With the room, ahead of everything else, and gone from the keep panel.
    const trigger = tagFor(rest, "button", "Close room");
    expect(trigger).toMatch(/^ class="btn btn--danger btn--tap"/);
    const at = rest.indexOf(`<button${trigger}>`);
    expect(at).toBeGreaterThan(rest.indexOf("Room code"));
    expect(at).toBeLessThan(rest.indexOf("Waiting for you"));
    expect(at).toBeLessThan(rest.indexOf("Admin link"));
    expect(rest.slice(rest.indexOf("Keep these questions"))).not.toContain("Close room");
    // Set apart by the panel's hairline: the row holding Close room is the
    // room card's own divided pane, after the pane with Present (owner: "add
    // separator before Close room").
    const pane = rest.lastIndexOf('<div class="panel__pane panel__pane--divided">', at);
    expect(pane).toBeGreaterThan(rest.indexOf("Present the wall"));
    expect(rest.slice(pane, at)).toContain(">Change room</a>");
    // The dialog: Close is destructive, Keep it open is its Cancel — ghost,
    // and the initial focus — and nothing in it is amber.
    const dialog = html.slice(html.indexOf("<dialog"));
    expect(dialog).toContain('aria-label="Close this Q&amp;A"');
    expect(tagFor(dialog, "button", "Close room")).toMatch(/^ class="btn btn--danger"/);
    const keep = tagFor(dialog, "button", "Keep it open");
    expect(keep).toMatch(/^ class="btn btn--ghost"/);
    expect(keep).toContain("data-overlay-autofocus");
    expect(dialog).not.toContain("btn--primary");
  });
  it("names the second-screen link as admin controls not to share, last in the panel on both platforms, and drops it once the room is closed (2026-10-06)", () => {
    for (const vendor of ["zoom", "meet"] as const) {
      const html = atRest(host({ vendor }));
      expect(html).not.toContain("Run it from another screen");
      // The last card (owner: "move it to the bottom … even below Keep these
      // questions"), after the waiting list and the surveys too.
      const card = html.indexOf('<h2 class="panel__title">Admin link</h2>');
      expect(card).toBeGreaterThan(html.indexOf("Keep these questions"));
      expect(card).toBeGreaterThan(html.indexOf("Waiting for you"));
      expect(card).toBeGreaterThan(html.indexOf("Surveys"));
      expect(html.slice(0, card)).toContain('<section class="panel"'); // the scan sees panels at all
      expect(html.slice(card)).not.toContain('<section class="panel"');
      expect(tagFor(html, "button", "Get admin link")).toContain('class="btn btn--ghost"');
      const plain = html.slice(card).replace(/<[^>]+>/g, "");
      expect(plain).toContain("Keep it to yourself. Anyone with this link can run your room: approve questions, launch surveys and close it.");
      // Only Zoom turns this panel into the wall; Meet presents on its stage.
      expect(plain.includes("presenting turns this panel into the wall")).toBe(vendor === "zoom");
      expect(host({ panel: closedPanel, vendor })).not.toContain("Admin link");
    }
  });
  it("gives a Meet host the same room controls as a Zoom host", () => {
    const html = host({ vendor: "meet" });
    expect(tagFor(html, "a", "Change room")).toContain('href="/embed/meet"');
    expect(tagFor(atRest(html), "button", "Close room")).toContain("btn--danger");
    expect(html).toContain("askone.test/r/ABC234");
  });
  it("keeps Meet's meet_sdk on every way back, so a later full load can reconnect the add-on (L13 review 1)", () => {
    search.value = "meet_sdk=abc123";
    try {
      expect(tagFor(host({ vendor: "meet" }), "a", "Change room")).toContain('href="/embed/meet?meet_sdk=abc123"');
      expect(tagFor(host({ panel: closedPanel, vendor: "meet" }), "a", "Start a new Q&A")).toContain('href="/embed/meet?meet_sdk=abc123"');
      // Zoom has no such parameter and keeps its own start screen.
      expect(tagFor(host({ vendor: "zoom" }), "a", "Change room")).toContain('href="/embed/zoom?choose=1"');
    } finally { search.value = ""; }
  });
  it("tells a closed Zoom room's drafts it cannot reopen, instead of the member console's Open the room (L2 review round 1)", () => {
    const draft = { id: "4c2f5f6e-63f6-4f27-9a7a-0a2d7c1b9a01", position: 0, status: "draft", kind: "choice", mode: "single",
      question: "Still interested?", resultsPublic: false, options: [{ id: "4c2f5f6e-63f6-4f27-9a7a-0a2d7c1b9a02", label: "Yes", count: 0 },
      { id: "4c2f5f6e-63f6-4f27-9a7a-0a2d7c1b9a03", label: "No", count: 0 }], respondents: 0, correctOptionId: null } as never;
    const html = host({ panel: closedPanel, surveys: [draft] });
    expect(html).toContain("can’t be reopened");
    expect(html).not.toContain("Open the room to launch this survey");
    // With no surveys at all, the same sentence, and no New survey to start a
    // draft that could never launch (L2 review round 2).
    const empty = host({ panel: closedPanel });
    expect(empty).toContain("can’t be reopened");
    expect(empty).not.toContain("launch it when the room is open");
    expect(empty).not.toContain(">New survey<");
  });
});
