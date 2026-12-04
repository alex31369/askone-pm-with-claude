import { describe, expect, it } from "vitest";
import { canonicalizeTimeZone, instantToWallTime, wallTimeToInstant } from "@/lib/time";

/* Real Intl/ICU time-zone rules and calendar arithmetic; no clock, database,
   identity or browser. Fixed transition dates pin compatible disambiguation. */

describe("time-zone validation", () => {
  it("stores Intl's canonical name, including aliases and mixed case", () => {
    expect(canonicalizeTimeZone("US/Eastern")).toBe("America/New_York");
    expect(canonicalizeTimeZone("europe/warsaw")).toBe("Europe/Warsaw");
    expect(canonicalizeTimeZone("Etc/UTC")).toBe("UTC");
  });

  it.each(["", "Europe/Imaginary", " Europe/Warsaw ", "<script>"])(
    "refuses invalid zone %j", (zone) => {
      expect(() => canonicalizeTimeZone(zone)).toThrow(RangeError);
      expect(() => wallTimeToInstant("2026-06-01T12:00", zone)).toThrow(RangeError);
      expect(() => instantToWallTime("2026-06-01T12:00Z", zone)).toThrow(RangeError);
    },
  );

  it("does not fall back to the machine's zone for a missing value", () => {
    expect(() => canonicalizeTimeZone(undefined as unknown as string)).toThrow(RangeError);
  });
});

describe("wall time to instant", () => {
  it("round-trips a fixed-offset zone in both seasons", () => {
    for (const month of ["01", "07"]) {
      const wall = `2026-${month}-16T12:00`;
      const instant = wallTimeToInstant(wall, "Etc/GMT-3");
      expect(instant.toISOString()).toBe(`2026-${month}-16T09:00:00.000Z`);
      expect(instantToWallTime(instant, "Etc/GMT-3")).toBe(wall);
    }
  });

  it("uses the selected zone, including non-hour offsets and a date rollover", () => {
    expect(wallTimeToInstant("2026-09-16T12:00", "Europe/Warsaw").toISOString())
      .toBe("2026-09-16T10:00:00.000Z");
    expect(wallTimeToInstant("2026-09-16T00:15", "Asia/Kathmandu").toISOString())
      .toBe("2026-09-15T18:30:00.000Z");
  });

  it("preserves seconds and milliseconds and validates leap years", () => {
    expect(wallTimeToInstant("2024-02-29T10:11:12.3", "UTC").toISOString())
      .toBe("2024-02-29T10:11:12.300Z");
    expect(wallTimeToInstant("0099-01-01T00:00", "UTC").toISOString())
      .toBe("0099-01-01T00:00:00.000Z");
  });

  it.each([
    "2026-02-29T12:00", "2026-04-31T12:00", "2026-13-01T12:00",
    "2026-00-01T12:00", "2026-01-00T12:00", "2026-01-01T24:00",
    "2026-01-01T12:60", "2026-01-01T12:00:60", "0000-01-01T12:00",
    "2026-1-1T12:00", "2026-01-01", "2026-01-01T12:00Z",
    "2026-01-01T12:00+01:00", "2026-01-01T12:00:00.1234", "",
  ])("refuses invalid or offset-bearing wall time %j", (wallTime) => {
    expect(() => wallTimeToInstant(wallTime, "UTC")).toThrow(RangeError);
  });

  it.each([
    ["Europe/Warsaw", "2026-03-29T01:59", "2026-03-29T00:59:00.000Z"],
    ["Europe/Warsaw", "2026-03-29T02:00", "2026-03-29T01:00:00.000Z"],
    ["Europe/Warsaw", "2026-03-29T02:30", "2026-03-29T01:30:00.000Z"],
    ["Europe/Warsaw", "2026-03-29T03:00", "2026-03-29T01:00:00.000Z"],
    ["America/New_York", "2026-03-08T01:59", "2026-03-08T06:59:00.000Z"],
    ["America/New_York", "2026-03-08T02:30", "2026-03-08T07:30:00.000Z"],
    ["America/New_York", "2026-03-08T03:00", "2026-03-08T07:00:00.000Z"],
  ])("moves skipped times forward across the spring boundary: %s %s", (zone, wallTime, expected) => {
    expect(wallTimeToInstant(wallTime, zone).toISOString()).toBe(expected);
  });

  it.each([
    ["Europe/Warsaw", "2026-10-25T01:59", "2026-10-24T23:59:00.000Z"],
    ["Europe/Warsaw", "2026-10-25T02:00", "2026-10-25T00:00:00.000Z"],
    ["Europe/Warsaw", "2026-10-25T02:30", "2026-10-25T00:30:00.000Z"],
    ["Europe/Warsaw", "2026-10-25T03:00", "2026-10-25T02:00:00.000Z"],
    ["America/New_York", "2026-11-01T00:59", "2026-11-01T04:59:00.000Z"],
    ["America/New_York", "2026-11-01T01:30", "2026-11-01T05:30:00.000Z"],
    ["America/New_York", "2026-11-01T02:00", "2026-11-01T07:00:00.000Z"],
  ])("chooses the earlier repeated time across the autumn boundary: %s %s", (zone, wallTime, expected) => {
    expect(wallTimeToInstant(wallTime, zone).toISOString()).toBe(expected);
  });

  it.each([
    ["2026-10-04T01:59", "2026-10-03T15:29:00.000Z"],
    ["2026-10-04T02:15", "2026-10-03T15:45:00.000Z"],
    ["2026-10-04T02:30", "2026-10-03T15:30:00.000Z"],
    ["2026-04-05T01:29", "2026-04-04T14:29:00.000Z"],
    ["2026-04-05T01:45", "2026-04-04T14:45:00.000Z"],
    ["2026-04-05T02:00", "2026-04-04T15:30:00.000Z"],
  ])("handles Lord Howe's half-hour gap and overlap: %s", (wallTime, expected) => {
    expect(wallTimeToInstant(wallTime, "Australia/Lord_Howe").toISOString()).toBe(expected);
  });

  it("moves a skipped calendar date forward by the whole gap", () => {
    const instant = wallTimeToInstant("2011-12-30T12:00", "Pacific/Apia");
    expect(instant.toISOString()).toBe("2011-12-30T22:00:00.000Z");
    expect(instantToWallTime(instant, "Pacific/Apia")).toBe("2011-12-31T12:00");
  });
});

describe("instant to wall time", () => {
  it("returns datetime-local minute precision for minute-based stored instants", () => {
    const instant = "2026-09-15T18:30:00.000Z";
    const wallTime = instantToWallTime(instant, "Asia/Kathmandu");
    expect(wallTime).toBe("2026-09-16T00:15");
    expect(wallTimeToInstant(wallTime, "Asia/Kathmandu").toISOString()).toBe(instant);
    expect(instantToWallTime(new Date(instant), "Asia/Kathmandu")).toBe(wallTime);
    expect(instantToWallTime("2026-09-16T00:15:00+05:45", "UTC"))
      .toBe("2026-09-15T18:30");
  });

  it("preserves nonzero seconds and milliseconds instead of rounding", () => {
    for (const [instant, expected] of [
      ["2026-09-16T10:00:59Z", "2026-09-16T12:00:59"],
      ["2026-09-16T10:00:00.001Z", "2026-09-16T12:00:00.001"],
      ["2026-09-16T10:00:59.999Z", "2026-09-16T12:00:59.999"],
    ]) {
      const wallTime = instantToWallTime(instant, "Europe/Warsaw");
      expect(wallTime).toBe(expected);
      expect(wallTimeToInstant(wallTime, "Europe/Warsaw").getTime())
        .toBe(new Date(instant).getTime());
    }
  });

  it("formats both sides of an actual skipped-hour boundary", () => {
    expect(instantToWallTime("2026-03-29T00:59:59Z", "Europe/Warsaw"))
      .toBe("2026-03-29T01:59:59");
    expect(instantToWallTime("2026-03-29T01:00:00Z", "Europe/Warsaw"))
      .toBe("2026-03-29T03:00");
  });

  it("displays both repeated-hour occurrences identically; parsing chooses earlier", () => {
    const earlier = "2026-10-25T00:30:00.000Z";
    const later = "2026-10-25T01:30:00.000Z";
    expect(instantToWallTime(earlier, "Europe/Warsaw")).toBe("2026-10-25T02:30");
    expect(instantToWallTime(later, "Europe/Warsaw")).toBe("2026-10-25T02:30");
    expect(wallTimeToInstant(instantToWallTime(later, "Europe/Warsaw"), "Europe/Warsaw")
      .toISOString()).toBe(earlier);
  });

  it("refuses invalid instants and strings whose zone would be inferred", () => {
    for (const instant of ["2026-09-16T12:00", "2026-09-16", "not a date",
      "2026-02-30T12:00Z", "2026-09-16T12:00+99:00", new Date(NaN)]) {
      expect(() => instantToWallTime(instant, "UTC")).toThrow(RangeError);
    }
  });
});
