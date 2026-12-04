import { describe, expect, it } from "vitest";
import { formatRoomStartTime, formatRoomStarts } from "@/lib/room-schedule";

describe("a room's advertised start", () => {
  it("does not manufacture a date or zone for an undated room", () => {
    expect(formatRoomStarts(null, null)).toBeNull();
    expect(formatRoomStarts("2026-09-23T16:00:00Z", null)).toBeNull();
  });

  it("prints the stored zone and its local clock, including midnight", () => {
    expect(formatRoomStarts("2026-09-23T16:00:00Z", "Europe/Warsaw"))
      .toBe("Starts Sep 23, 18:00 · Europe/Warsaw");
    expect(formatRoomStarts("2026-09-22T22:00:00Z", "Europe/Warsaw"))
      .toBe("Starts Sep 23, 00:00 · Europe/Warsaw");
    expect(formatRoomStarts("2026-09-23T16:00:00Z", "UTC"))
      .toBe("Starts Sep 23, 16:00 · UTC");
  });

  it("says Starts, the field's name, and leaves the word off where a column already says it", () => {
    expect(formatRoomStarts("2026-11-07T22:25:00Z", "Europe/Warsaw")).toBe("Starts Nov 7, 23:25 · Europe/Warsaw");
    expect(formatRoomStartTime("2026-11-07T22:25:00Z", "Europe/Warsaw")).toBe("Nov 7, 23:25 · Europe/Warsaw");
    expect(formatRoomStartTime(null, "Europe/Warsaw")).toBeNull();
    // An opening is the host's act (Open now); a start time is only a label.
    expect(formatRoomStarts("2026-11-07T22:25:00Z", "Europe/Warsaw")).not.toMatch(/^Opens/);
  });

  it("uses the stored zone's DST offset on either side of the spring jump", () => {
    expect(formatRoomStarts("2026-03-29T00:30:00Z", "Europe/Warsaw"))
      .toBe("Starts Mar 29, 01:30 · Europe/Warsaw");
    expect(formatRoomStarts("2026-03-29T01:30:00Z", "Europe/Warsaw"))
      .toBe("Starts Mar 29, 03:30 · Europe/Warsaw");
  });
});
