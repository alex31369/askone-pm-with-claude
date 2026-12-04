import { describe, expect, it } from "vitest";
import { roomRequestKey } from "@/lib/room-request";

/* The retry identity for creating a room. This is the rule that decides whether
   a second click makes a second room or replays the first, so it is pinned here
   rather than left inline in the form. Found by review (`011` stage 2, round 3):
   Starts was part of the identity for both intents while only Prepare sends it,
   so an uncertain Open now followed by a nudge of Starts opened a second room. */

const base = { name: "Standup", moderated: true, startsAt: "", startsTz: "Europe/Warsaw" };

describe("the key an uncertain attempt is retried under", () => {
  it("is unchanged by the fields the request actually repeats", () => {
    expect(roomRequestKey("open", base)).toBe(roomRequestKey("open", { ...base }));
    expect(roomRequestKey("prepare", base)).toBe(roomRequestKey("prepare", { ...base }));
  });

  it("never lets Prepare and Open now replay into each other", () => {
    expect(roomRequestKey("open", base)).not.toBe(roomRequestKey("prepare", base));
  });

  it.each(["open", "prepare"] as const)("retries blank and Q&A names under the same %s key", (intent) => {
    const defaultKey = roomRequestKey(intent, { ...base, name: "Q&A" });
    for (const name of ["", "   ", " Q&A "]) {
      expect(roomRequestKey(intent, { ...base, name })).toBe(defaultKey);
    }
  });

  it.each(["open", "prepare"] as const)("ignores surrounding name whitespace in the %s key", (intent) => {
    for (const name of [" Standup", "Standup ", " Standup "]) {
      expect(roomRequestKey(intent, { ...base, name })).toBe(roomRequestKey(intent, base));
    }
  });

  it("changes when the room being asked for changes", () => {
    for (const intent of ["open", "prepare"] as const) {
      expect(roomRequestKey(intent, base)).not.toBe(roomRequestKey(intent, { ...base, name: "Retro" }));
      expect(roomRequestKey(intent, base)).not.toBe(roomRequestKey(intent, { ...base, moderated: false }));
    }
  });

  it("ignores Starts for Open now, because open_room is never told it", () => {
    // "Starts applies to Prepare": the two calls below are the same creation as
    // far as the database is concerned, so the second must replay the first.
    expect(roomRequestKey("open", { ...base, startsAt: "2026-09-23T18:00" }))
      .toBe(roomRequestKey("open", { ...base, startsAt: "" }));
    expect(roomRequestKey("open", { ...base, startsTz: "UTC" }))
      .toBe(roomRequestKey("open", base));
  });

  it("counts Starts for Prepare, because prepare_room stores it", () => {
    expect(roomRequestKey("prepare", { ...base, startsAt: "2026-09-23T18:00" }))
      .not.toBe(roomRequestKey("prepare", { ...base, startsAt: "" }));
    expect(roomRequestKey("prepare", { ...base, startsAt: "2026-09-23T18:00", startsTz: "UTC" }))
      .not.toBe(roomRequestKey("prepare", { ...base, startsAt: "2026-09-23T18:00" }));
  });
});
