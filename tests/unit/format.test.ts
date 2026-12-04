import { describe, expect, it } from "vitest";
import { dayLabel, elapsedLabel, pluralLabel, purgeLabel } from "@/lib/format";

/* The counted values the instrument shows. `now` is a parameter, so these are
   not time-dependent and cannot flake. */

const NOW = new Date("2026-08-27T12:00:00Z");

describe("how long a room has been open", () => {
  it("counts completed minutes, then hours and minutes", () => {
    expect(elapsedLabel("2026-08-27T11:47:56Z", NOW)).toBe("12 min");
    expect(elapsedLabel("2026-08-27T11:59:59Z", NOW)).toBe("<1 min");
    expect(elapsedLabel("2026-08-27T10:29:00Z", NOW)).toBe("1 h 31 min");
  });

  it("never counts backwards", () => {
    expect(elapsedLabel("2026-08-27T12:00:30Z", NOW)).toBe("<1 min");
  });
});

describe("what a closed room says about itself", () => {
  it("names the day it closed", () => {
    expect(dayLabel("2026-08-21T09:00:00Z")).toBe("Aug 21");
  });

  it("counts down to the purge, and stops at it", () => {
    expect(purgeLabel("2026-09-20T12:00:00Z", NOW)).toBe("deleted in 24 days");
    expect(purgeLabel("2026-08-28T12:00:00Z", NOW)).toBe("deleted tomorrow");
    expect(purgeLabel("2026-08-26T12:00:00Z", NOW)).toBe("deleted");
    expect(purgeLabel(null, NOW)).toBeNull();
  });
});


describe("named room counts", () => {
  it("keeps one singular and zero or several plural", () => {
    for (const noun of ["question", "participant"]) {
      expect(pluralLabel(0, noun)).toBe(`${noun}s`);
      expect(pluralLabel(1, noun)).toBe(noun);
      expect(pluralLabel(2, noun)).toBe(`${noun}s`);
    }
    expect(elapsedLabel("2026-08-27T11:44:00Z", NOW)).toBe("16 min");
    expect(elapsedLabel("2026-08-27T11:00:00Z", NOW)).toBe("1 h 0 min");
  });
});
