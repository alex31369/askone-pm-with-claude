import { describe, expect, it, vi } from "vitest";

/* `/docs/invite-participants`. Participant caps come from the plan module, so
 * it is replaced with odd values to prove the page derives them. */
const plan = vi.hoisted(() => ({
  FREE: { planName: "Free", openRoomLimit: 3, participantCap: 275, aiQuestionLimit: 1, branding: false },
  PREMIUM: { planName: "Premium", openRoomLimit: 12, participantCap: 2500, aiQuestionLimit: 1, branding: true },
}));
vi.mock("@/lib/plan", () => plan);
/* The page prints its own host from `APP_URL` when it is imported; the
 * assertions below are production's. */
vi.hoisted(() => { process.env.APP_URL = "https://askone.org/"; });

import InviteParticipantsPage from "@/app/docs/invite-participants/page";
import { MAX_DISPLAY_NAME, MAX_QUESTION } from "@/lib/limits";
import { NAME_MODERATION_REFUSAL } from "@/lib/moderation-copy";
import { CODE_ALPHABET } from "@/lib/room-code";
import { ROOM_ACTIONS } from "@/components/screens/room-actions";
import { bolded, links, markup, normalise, source, text } from "./support/docs";

const html = markup(InviteParticipantsPage);
const guide = text(html);

const HOST_ROOM = source("src/components/screens/HostRoom.tsx");
const JOIN_QR = source("src/components/screens/JoinQr.tsx");
const COPY_LINK = source("src/components/screens/CopyLink.tsx");
const ROOM_PAGE = source("src/components/screens/RoomPage.tsx");
const ROOM_ACTIONS_SOURCE = source("src/components/screens/room-actions.ts");
const ACTIONS = source("src/app/actions.ts");
const EMBED_SESSION = source("src/components/screens/EmbedSession.tsx");

const QUOTED: ReadonlyArray<readonly [string, string]> = [
  ["Join code", HOST_ROOM],
  ["Copy link", COPY_LINK],
  ["Show QR", JOIN_QR],
  ["Download PNG", JOIN_QR],
  ["Open as a participant", HOST_ROOM],
  ["Open projector", ROOM_ACTIONS_SOURCE],
  ["Ask", ROOM_PAGE],
  ["Waiting for the host", ROOM_PAGE],
  ["Top", ROOM_PAGE],
  ["Recent", ROOM_PAGE],
  ["Answered", ROOM_PAGE],
  ["Guest · add a name", ROOM_PAGE],
  ["Save", ROOM_PAGE],
  ["Joined", HOST_ROOM],
  ["Room code or link", EMBED_SESSION],
  ["Open room", EMBED_SESSION],
  ["Start activity for everyone", EMBED_SESSION],
];
/** Quoted messages, in quotation marks rather than bold. */
const MESSAGES: ReadonlyArray<readonly [string, string]> = [
  ["This room hasn't opened yet", ROOM_PAGE],
  ["Turn cookies on to join this room.", ROOM_PAGE],
  ["This room is full — it has reached the number of people the plan allows.", ACTIONS],
];
const EMPHASIS = ["askone.org/r/", "Free", "Premium", "Zoom", "Google Meet", "Google Slides", "ChatGPT"];

describe("the Invite participants guide quotes what the product renders", () => {
  it.each([...QUOTED, ...MESSAGES])("still renders %j", (quoted, file) => {
    expect(guide).toContain(quoted);
    expect(normalise(file).replace(/&apos;/g, "'")).toContain(quoted);
  });

  it("pins every bold phrase", () => {
    const pinned = new Set([...QUOTED.map(([quoted]) => quoted), ...EMPHASIS]);
    expect(bolded(html).filter(phrase => !pinned.has(phrase))).toEqual([]);
  });

  it("opens the projector from a public, permissionless action", () => {
    const projector = ROOM_ACTIONS.find(action => action.id === "projector");
    expect(projector?.label).toBe("Open projector");
    expect(projector?.permission).toBeNull();
    expect(guide).toContain("The projector needs no sign-in");
  });
});

describe("the Invite participants guide states the enforced facts", () => {
  it("names exactly the characters a join code never uses", () => {
    const listed = guide.match(/codes never use ([^.]*?), so there/)![1].split(/, | or /);
    const unused = [..."ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789"].filter(character => !CODE_ALPHABET.includes(character));
    expect(listed).toEqual(unused);
    expect(listed.length).toBeGreaterThan(0);
  });

  it("says letter case does not matter, which is how the room is looked up", () => {
    expect(guide).toContain("Upper or lower case both work");
    expect(source("src/lib/rooms.ts")).toContain('.eq("code", code.toUpperCase())');
  });

  it("derives the participant caps from the plan module", () => {
    expect(guide).toContain("Free : up to 275 participants in each room.");
    expect(guide).toContain("Premium : up to 2,500 participants in each room.");
    expect(guide).not.toMatch(/\b100 participants\b|\b1,000 participants\b/);
  });

  it("states the question and name limits and the name refusal from their sources", () => {
    expect(guide).toContain(`a question of up to ${MAX_QUESTION} characters`);
    expect(guide).toContain(`type up to ${MAX_DISPLAY_NAME} characters`);
    expect(guide).toContain(`"${normalise(NAME_MODERATION_REFUSAL)}"`);
  });

  it("counts participants the way the Report does: taking part, not reading", () => {
    expect(guide).toContain("ask, vote, set a name or answer a survey. Reading the room does not count.");
    expect(source("src/components/screens/RoomReport.tsx")).toContain("when they ask, vote, set a name or answer a survey");
  });

  it("links the integration guides, and the moderation guide for names", () => {
    for (const href of ["/docs/zoom", "/docs/meet", "/docs/slides", "/docs/chatgpt", "/docs/moderation"]) expect(links(html)).toContain(href);
  });
});
