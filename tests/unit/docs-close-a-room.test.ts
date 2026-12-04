import { describe, expect, it, vi } from "vitest";

import CloseARoomPage from "@/app/docs/close-a-room/page";
import PrivacyPage from "@/app/privacy/page";
import TermsPage from "@/app/terms/page";
import { ROOM_ACTIONS } from "@/components/screens/room-actions";
import { MAX_PREPARED_ROOMS } from "@/lib/limits";
import { ZOOM_CLOSED_RETENTION_SECONDS, ZOOM_OPEN_MAX_SECONDS } from "@/lib/zoom-policy";
import { bolded, links, markup, normalise, source, text } from "./support/docs";

/* `/docs/close-a-room`. Retention is the trap: organization rooms carry an
 * intended 30-day date, and no job deletes them. So the
 * guide's retention claims are pinned to agree with the privacy policy and the
 * terms — not merely to contain words — and its organization-room section is
 * held to never promising an automatic deletion, in any wording. */

const html = markup(CloseARoomPage);
const guide = text(html);
const ROOM_ACTIONS_SOURCE = source("src/components/screens/room-actions.ts");

const QUOTED: ReadonlyArray<readonly [string, string]> = [
  ["Close room", ROOM_ACTIONS_SOURCE],
  ["Reopen for participants", ROOM_ACTIONS_SOURCE],
  ["Duplicate", ROOM_ACTIONS_SOURCE],
  ["Delete room", ROOM_ACTIONS_SOURCE],
];

describe("the Closing guide quotes controls the product renders", () => {
  it.each(QUOTED)("still renders %j", (quoted, file) => {
    expect(guide).toContain(quoted);
    expect(normalise(file)).toContain(quoted);
  });

  it("pins every bold phrase", () => {
    // The two durations in bold come from the shared retention statement.
    const pinned = new Set([...QUOTED.map(([quoted]) => quoted), "…", "30 days after the room is closed",
      `${ZOOM_OPEN_MAX_SECONDS / 3600} hours after it opens`, `${ZOOM_CLOSED_RETENTION_SECONDS / 86400} days after it closes`,
      "15 minutes", "Sign up to keep your rooms"]);
    expect(bolded(html).filter(phrase => !pinned.has(phrase))).toEqual([]);
  });

  it("matches each lifecycle claim to the action that implements it", () => {
    const action = (id: string) => ROOM_ACTIONS.find(entry => entry.id === id)!;
    expect(action("close").permission).toBe("room:manage");
    expect(guide).toContain("Only administrators can close a room.");
    expect(action("reopen").statuses).toEqual(["closed"]);
    expect(action("duplicate").statuses).toEqual(["prepared", "open", "closed"]);
    expect(guide).toContain("You can duplicate a room in any state");
    expect(guide).toContain(`counts toward your ${MAX_PREPARED_ROOMS} upcoming rooms`);
    expect(action("delete").statuses).toEqual(["prepared"]);
    expect(guide).toContain("Only upcoming rooms can be deleted from the console");
  });

  it("says closing keeps the room, as the close confirmation does", () => {
    expect(ROOM_ACTIONS_SOURCE).toContain("The questions and link stay, and you can reopen the room.");
    expect(guide).toContain("Closing does not delete the room, its questions or its survey results");
  });
});

describe("the Closing guide agrees with the legal pages about retention", () => {
  const privacy = text(markup(PrivacyPage));
  const terms = text(markup(TermsPage));
  const organization = guide.slice(guide.indexOf("Organization rooms"), guide.indexOf("Rooms started without an account"));

  it("makes the privacy policy's 30-day claim and its admission about the sweep", () => {
    expect(organization.length).toBeGreaterThan(100); // the section was found
    expect(privacy).toContain("30 days after it is closed");
    expect(organization).toContain("30 days after the room is closed");
    expect(privacy).toMatch(/sweeps expired organization rooms is not running yet/);
    expect(organization).toMatch(/sweeps expired organization rooms is not running yet/);
    expect(privacy).toContain("delete on request");
    expect(organization).toContain("delete on request");
    expect(terms).toContain("Export what you need before then.");
    expect(organization).toContain("Export what you need before then.");
  });

  it("never promises that organization rooms are deleted automatically", () => {
    const promise = /\b(?:automatically|scheduled)\b[^.]*\b(?:deleted|removed|purged|erased)\b|\b(?:is|are|will be|gets?)\s+(?:automatically\s+)?(?:deleted|removed|purged|erased)\b/i;
    expect(promise.test("Room data is deleted 30 days after the room is closed.")).toBe(true); // the guard can fire
    expect(organization).not.toMatch(promise);
  });

  it("uses the shared statement for rooms started without an account", () => {
    expect(html).toContain('data-retention="anonymous-zoom"');
    expect(guide).toContain(`${ZOOM_OPEN_MAX_SECONDS / 3600} hours after it opens`);
    expect(guide).toContain(`${ZOOM_CLOSED_RETENTION_SECONDS / 86400} days after it closes`);
  });

  it("only tells the reader to ask where there is somewhere to ask", async () => {
    // Both branches rendered and pinned, as `docs-zoom.test.ts` does, so the
    // result never depends on what this machine's `.env` holds.
    const render = async (email: string) => {
      vi.resetModules();
      vi.stubEnv("NEXT_PUBLIC_LEGAL_CONTACT_EMAIL", email);
      const page = await import("@/app/docs/close-a-room/page");
      return text(markup(page.default));
    };
    try {
      const unconfigured = await render("");
      expect(unconfigured).toContain("Write to the postal address under Support and we will.");
      expect(unconfigured).toMatch(/Support .*HURYN Sp\. z o\.o\., ul\./); // the postal address is under Support
      expect(unconfigured).not.toContain("mailto:");
      const configured = await render("legal@example.test");
      expect(configured).toContain("Ask us at legal@example.test and we will.");
      expect(configured).not.toContain("Write to the postal address under Support");
    } finally {
      vi.unstubAllEnvs();
      vi.resetModules();
    }
  });

  it("links the privacy policy and the results guide", () => {
    for (const href of ["/privacy", "/docs/survey-results"]) expect(links(html)).toContain(href);
  });
});
