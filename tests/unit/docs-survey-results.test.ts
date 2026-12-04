import { describe, expect, it } from "vitest";

import SurveyResultsPage from "@/app/docs/survey-results/page";
import { ROOM_ACTIONS } from "@/components/screens/room-actions";
import { CSV_HEADER, SURVEYS_CSV_HEADER } from "@/lib/export";
import { bolded, links, markup, normalise, source, text } from "./support/docs";

/* `/docs/survey-results`. Who may export is the claim with a cost if wrong,
 * so it is held to the permission each export action declares, which
 * `room-action-permissions.test.ts` in turn holds to the server's guard. */

const html = markup(SurveyResultsPage);
const guide = text(html);

const HOST_ROOM = source("src/components/screens/HostRoom.tsx");
const ROOM_REPORT = source("src/components/screens/RoomReport.tsx");
const ROOM_ACTIONS_SOURCE = source("src/components/screens/room-actions.ts");

const QUOTED: ReadonlyArray<readonly [string, string]> = [
  ["Surveys", source("src/components/screens/SurveysPanel.tsx")],
  ["Responses", source("src/components/screens/WordCloudSubmissions.tsx")],
  ["Hide", source("src/components/screens/WordCloudSubmissions.tsx")],
  ["Audience view", HOST_ROOM],
  ["Open as a participant", HOST_ROOM],
  ["Participants see results", source("src/components/screens/SurveyEditor.tsx")],
  ["Remove from screens", source("src/components/screens/ClosedSurveyScreens.tsx")],
  ["Report", ROOM_REPORT],
  ["Participants", ROOM_REPORT],
  ["Engagement", ROOM_REPORT],
  ["Questions", ROOM_REPORT],
  ["Participation", ROOM_REPORT],
  ["Survey results", ROOM_REPORT],
  ["Export", source("src/components/screens/RoomActions.tsx")],
  ["Export Q&A", ROOM_ACTIONS_SOURCE],
  ["Export surveys", ROOM_ACTIONS_SOURCE],
  ["Copy answers link", ROOM_ACTIONS_SOURCE],
];

describe("the View survey results guide quotes what the product renders", () => {
  it.each(QUOTED)("still renders %j", (quoted, file) => {
    expect(guide).toContain(quoted);
    expect(normalise(file)).toContain(quoted);
  });

  it("pins every bold phrase", () => {
    const pinned = new Set(QUOTED.map(([quoted]) => quoted));
    expect(bolded(html).filter(phrase => !pinned.has(phrase))).toEqual([]);
  });
});

describe("the View survey results guide states the enforced facts", () => {
  const action = (id: string) => ROOM_ACTIONS.find(entry => entry.id === id)!;

  it("gives exports to administrators only, as each export action declares", () => {
    for (const id of ["export-qa", "export-surveys", "export-answers-link"]) {
      expect(action(id).permission, id).toBe("room:manage");
    }
    expect(guide).toContain("Administrators can download a room's data as CSV");
    expect(guide).toContain("Moderators cannot export.");
  });

  it("offers each export in the states the action allows", () => {
    expect(action("export-qa").statuses).toEqual(["open", "closed"]);
    expect(guide).toContain("Available once the room has opened.");
    expect(action("export-answers-link").statuses).toEqual(["closed"]);
    expect(guide).toContain("Copy answers link , on a closed room");
    expect(action("export-surveys").statuses).toEqual(["prepared", "open", "closed"]);
    expect(guide).toContain("export them as CSV at any time");
  });

  it("lists the Q&A export's columns and the survey export's limits as the files have them", () => {
    expect(CSV_HEADER.trim().split(",")).toEqual(
      ["Question", "Answer", "Answered at", "Display name", "Status", "Votes", "Pinned", "Asked at"]);
    expect(guide).toMatch(/host's comment, when it was answered, the asker's display name, its status, votes, whether it was pinned and when it was asked/);
    expect(SURVEYS_CSV_HEADER).toContain("Correct");
    expect(SURVEYS_CSV_HEADER).not.toMatch(/participant|display name|token/i);
    expect(guide).toContain("It never contains individual answers or who gave them");
  });

  it("explains who the Report counts in the Report's own terms", () => {
    expect(ROOM_REPORT).toContain("A phone that only read the room is not counted.");
    expect(guide).toContain("Someone who only read the room is not counted.");
    expect(ROOM_REPORT).toContain("Figures are current. Moderation after closing can change them.");
    expect(guide).toContain("moderation after closing can change them");
  });

  it("links the survey and MCP guides", () => {
    for (const href of ["/docs/publish-a-survey", "/docs/mcp"]) expect(links(html)).toContain(href);
  });
});
