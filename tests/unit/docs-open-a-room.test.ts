import { describe, expect, it, vi } from "vitest";

/* `/docs/open-a-room`. The plan figures must be the enforced ones, so the plan
 * module is replaced with deliberately odd allowances, as
 * `marketing-pricing.test.ts` does: a page that typed "1 open room" by hand
 * would still pass against the real values and fail here. */
const plan = vi.hoisted(() => ({
  FREE: { planName: "Free", openRoomLimit: 3, participantCap: 275, aiQuestionLimit: 1, branding: false },
  PREMIUM: { planName: "Premium", openRoomLimit: 12, participantCap: 2500, aiQuestionLimit: 1, branding: true },
}));
vi.mock("@/lib/plan", () => plan);

import OpenARoomPage from "@/app/docs/open-a-room/page";
import { MAX_PREPARED_ROOMS, MAX_ROOM_NAME } from "@/lib/limits";
import { MODERATION_CHOICES } from "@/lib/moderation-copy";
import { DEFAULT_ROOM_NAME } from "@/lib/room-request";
import { ROOM_ACTIONS } from "@/components/screens/room-actions";
import { bolded, links, markup, normalise, source, text } from "./support/docs";

const html = markup(OpenARoomPage);
const guide = text(html);

const SITE_NAV = source("src/components/screens/SiteNav.tsx");
const OPEN_ROOM_FORM = source("src/components/screens/OpenRoomForm.tsx");
const HOST_ROOMS = source("src/components/screens/HostRooms.tsx");
const HOST_ROOM = source("src/components/screens/HostRoom.tsx");
const ROOM_ACTIONS_SOURCE = source("src/components/screens/room-actions.ts");

/** Every control the guide names in bold, beside the file that renders it. */
const QUOTED: ReadonlyArray<readonly [string, string]> = [
  ["Start free", SITE_NAV],
  ["Sign in", SITE_NAV],
  ["Rooms", OPEN_ROOM_FORM],
  ["Live", HOST_ROOMS],
  ["Upcoming", HOST_ROOMS],
  ["Past", HOST_ROOMS],
  ["New room", OPEN_ROOM_FORM],
  ["Name", OPEN_ROOM_FORM],
  ["Starts (optional)", OPEN_ROOM_FORM],
  ["Moderation", OPEN_ROOM_FORM],
  ["Open now", OPEN_ROOM_FORM],
  ["Save as upcoming", OPEN_ROOM_FORM],
  ["Room settings", HOST_ROOM],
  ["Delete room", ROOM_ACTIONS_SOURCE],
];
/** Bold that is not a control: plan names and the moderation options, each
 *  checked against its own source below. */
const EMPHASIS = ["Free", "Premium", "…", ...MODERATION_CHOICES.map(choice => choice.title)];

describe("the Open a room guide quotes controls the product renders", () => {
  it.each(QUOTED)("still renders %j", (quoted, file) => {
    expect(guide).toContain(quoted);
    expect(normalise(file)).toContain(quoted);
  });

  it("pins every bold phrase, so a new control name cannot arrive unchecked", () => {
    const pinned = new Set([...QUOTED.map(([quoted]) => quoted), ...EMPHASIS]);
    expect(bolded(html).length).toBeGreaterThan(QUOTED.length);
    expect(bolded(html).filter(phrase => !pinned.has(phrase))).toEqual([]);
  });

  it("names the console's Open now, the prepared room's own action", () => {
    expect(ROOM_ACTIONS.find(action => action.id === "open")?.label).toBe("Open now");
    expect(ROOM_ACTIONS.find(action => action.id === "delete")?.statuses).toEqual(["prepared"]);
    expect(guide).toContain("Only upcoming rooms can be deleted.");
  });
});

describe("the Open a room guide states the enforced facts", () => {
  it("derives the open-room limits from the plan module", () => {
    expect(guide).toContain("Free : 3 open rooms at a time.");
    expect(guide).toContain("Premium : up to 12 open rooms at a time.");
    expect(guide).not.toMatch(/\b1 open room\b|\b10 open rooms\b/);
  });

  it("states the name limit, the blank-name default and the upcoming-room allowance", () => {
    expect(guide).toContain(`in up to ${MAX_ROOM_NAME} characters`);
    expect(guide).toContain(`the room is called "${DEFAULT_ROOM_NAME}"`);
    expect(guide).toContain(`up to ${MAX_PREPARED_ROOMS} upcoming rooms`);
  });

  it("offers the three moderation choices in the product's own words, with AI as the default", () => {
    for (const choice of MODERATION_CHOICES) expect(guide).toContain(`${choice.title} — ${normalise(choice.hint)}`);
    expect(OPEN_ROOM_FORM).toContain('useState<ModerationMode>("ai")');
    expect(guide).toContain("AI moderation is selected for you");
  });

  it("says a start time is information only, as the form does", () => {
    expect(guide).toContain("a room never opens by itself");
    expect(OPEN_ROOM_FORM).toContain("The room will not open automatically.");
  });

  it("links the guides it hands off to", () => {
    for (const href of ["/docs/moderation", "/docs/invite-participants", "/docs/zoom", "/docs/chatgpt", "/pricing"]) {
      expect(links(html)).toContain(href);
    }
  });
});
