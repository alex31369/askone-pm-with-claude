import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const search = vi.hoisted(() => ({ value: "" }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/embed/zoom",
  useSearchParams: () => new URLSearchParams(search.value),
}));
import { EmbedControls, EmbedSessionContext } from "@/components/screens/EmbedSession";
import { MEETING_PAGES } from "@/components/screens/MeetingLegal";
import { OUTSIDE_ZOOM } from "@/lib/zoom-policy";

const ORIGIN = "https://askone.test";
/** Privacy and Terms as text, never links: inside Zoom a link opens nothing
 *  (owner, `2026-10-06`). */
const LEGAL_TEXT = '<span class="address">Privacy: askone.test/privacy</span> · <span class="address">Terms: askone.test/terms</span>';

/* An attendee the call carried in sees the room, not a host's toolbar
   (owner, `2026-10-01`). Opening a room by code keeps Present, because
   anyone presenting a room from their own panel is a feature. */
describe("the embed toolbar above a room", () => {
  beforeEach(() => { search.value = ""; });

  it("shows an invited attendee only Change room and the legal links", () => {
    search.value = "code=ABC234&via=invite";
    const html = renderToStaticMarkup(createElement(EmbedControls, { vendor: "zoom", code: "ABC234", origin: ORIGIN }));
    expect(html).toContain('href="/embed/zoom?choose=1"');
    expect(html).toContain(LEGAL_TEXT);
    expect(html).not.toMatch(/href="\/(?:privacy|terms)"/);
    for (const host of ["Present the wall", MEETING_PAGES.console.lead, "Projector link", "Back to start"]) expect(html).not.toContain(host);
  });

  it("keeps Present for someone who opened the room by code", () => {
    search.value = "code=ABC234";
    const html = renderToStaticMarkup(createElement(EmbedControls, { vendor: "zoom", code: "ABC234", origin: ORIGIN }));
    expect(html).toContain("Present the wall");
    expect(html).toContain(LEGAL_TEXT);
    expect(html).not.toMatch(/href="\/(?:privacy|terms)"/);
  });

  it("offers a way back to the panel on the wall before it is shared", () => {
    search.value = "code=ABC234";
    const html = renderToStaticMarkup(createElement(EmbedControls, { vendor: "zoom", code: "ABC234", stage: true, origin: ORIGIN }));
    expect(html).toContain("Back to panel");
    expect(html).toContain("Share wall and invite everyone");
  });
  it("says presenting works from Zoom only while Zoom is unreachable, never beside a working bridge (L3 review round 1)", () => {
    search.value = "code=ABC234";
    const render = (bridge: unknown, error: string | null) => renderToStaticMarkup(createElement(EmbedSessionContext.Provider,
      { value: { bridge: bridge as never, error } }, createElement(EmbedControls, { vendor: "zoom", code: "ABC234", origin: ORIGIN })));
    const outside = render(null, "sdk failed");
    expect(outside).toContain(OUTSIDE_ZOOM);
    // The wall's address to copy, not a link: this state also happens inside
    // Zoom when an old client cannot start the SDK (owner, 2026-10-06).
    expect(outside).toMatch(/<div class="copy-link" role="group" aria-label="Projector link"><span class="address">askone\.test\/r\/ABC234\/projector<\/span><button class="mono-action mono-action--icon"[^>]*aria-label="Copy projector link"/);
    expect(outside).not.toContain('href="/r/ABC234/projector"');
    expect(outside).not.toContain("field__error");
    const live = render({ start: async () => undefined }, "Could not receive the room. Enter its code to join.");
    expect(live).not.toContain(OUTSIDE_ZOOM);
    expect(live).toContain("Could not receive the room.");
    expect(live).not.toContain("/projector");
  });
});

/** The opening tag of the one anchor reading `label`. Next's Link renders an
 *  anchor, so markup cannot tell it from a plain one; the e2e suite proves the
 *  navigation stays in the document. */
const anchor = (html: string, label: string) => {
  const found = [...html.matchAll(/<a\b([^>]*)>([^<]*)<\/a>/g)].filter(([, , text]) => text === label);
  expect(found, `exactly one link reading ${label}`).toHaveLength(1);
  return found[0][1];
};

describe("a room the panel shows without host controls", () => {
  // Owner, 2026-10-07: the panel opened on a closed room with no host
  // controls, and the only way out was a small Zoom link — none at all in Meet.
  beforeEach(() => { search.value = "code=ABC234"; });
  const render = (vendor: "zoom" | "meet", closed: boolean, stage = false) =>
    renderToStaticMarkup(createElement(EmbedControls, { vendor, code: "ABC234", closed, stage, origin: ORIGIN }));

  it.each(["zoom", "meet"] as const)("makes Back to start the one primary on a closed %s room, with no presenting", vendor => {
    const html = render(vendor, true);
    expect(anchor(html, "Back to start")).toContain('class="btn btn--primary"');
    expect(html.match(/btn--primary/g)).toHaveLength(1);
    for (const gone of ["Present the wall", "Start activity for everyone", "Change room"]) expect(html).not.toContain(gone);
  });
  it.each(["zoom", "meet"] as const)("offers an open %s room Change room beside Present, as a plain link", vendor => {
    const html = render(vendor, false);
    expect(html).toContain(vendor === "zoom" ? "Present the wall" : "Start activity for everyone");
    expect(anchor(html, "Change room")).not.toContain("btn");
    expect(html).not.toContain("Back to start");
  });
  it("sends Zoom back with choose=1 and Meet without it, keeping meet_sdk", () => {
    expect(anchor(render("zoom", true), "Back to start")).toContain('href="/embed/zoom?choose=1"');
    expect(anchor(render("zoom", false), "Change room")).toContain('href="/embed/zoom?choose=1"');
    search.value = "code=ABC234&meet_sdk=token";
    expect(anchor(render("meet", true), "Back to start")).toContain('href="/embed/meet?meet_sdk=token"');
    expect(anchor(render("meet", false), "Change room")).toContain('href="/embed/meet?meet_sdk=token"');
  });
  it("leaves the wall's own controls alone: Zoom's way out of a stage is Back to panel", () => {
    const html = render("zoom", true, true);
    expect(html).toContain("Share wall and invite everyone"); expect(html).toContain("Back to panel");
    expect(html).not.toContain("Back to start"); expect(html).not.toContain("Change room");
  });
  it("offers a closed room's wall address nowhere, outside Zoom either, as the host panel does not", () => {
    const outside = (closed: boolean) => renderToStaticMarkup(createElement(EmbedSessionContext.Provider,
      { value: { bridge: null, error: "sdk failed" } }, createElement(EmbedControls, { vendor: "zoom", code: "ABC234", closed, origin: ORIGIN })));
    expect(outside(false)).toContain('aria-label="Projector link"');
    expect(outside(true)).not.toContain("Projector link");
  });
  it("gives an invited attendee no host action on a closed room either, only Change room", () => {
    search.value = "code=ABC234&via=invite";
    const html = render("zoom", true);
    expect(anchor(html, "Change room")).toContain('href="/embed/zoom?choose=1"');
    expect(html).not.toContain("Back to start");
  });
});

describe("the console, from the panel", () => {
  // "Choose a room in the console ↗" opened nothing inside Zoom (owner,
  // 2026-10-06): its address, as text, on the picker and above a room.
  beforeEach(() => { search.value = ""; });
  it.each([undefined, "ABC234"])("shows the console's address and no link to it (code %s)", code => {
    if (code) search.value = `code=${code}`;
    const html = renderToStaticMarkup(createElement(EmbedControls, { vendor: "zoom", code, origin: ORIGIN }));
    expect(html).toContain(`${MEETING_PAGES.console.lead} <span class="address">askone.test${MEETING_PAGES.console.path}</span>`);
    expect(html).not.toContain('href="/rooms"');
    expect(html).not.toContain("console ↗");
  });
});
