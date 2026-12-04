import { describe, expect, it } from "vitest";
import { feedOptions, parseHistoryCursor } from "@/lib/feed";

describe("question feed cursors", () => {
  const keys = { bucket: 1, pin: 1, score: -3, time: "123456", id: "00000000-0000-4000-8000-000000000001" };

  it.each(["moderate", "audience", "answered"] as const)("accepts an untagged legacy cursor in %s", view => {
    const cursor = JSON.stringify(keys);
    expect(feedOptions({ sort: "recent", cursor }, view)).toEqual({ sort: "recent", cursor });
  });

  it.each(["moderate", "audience", "answered"] as const)("checks a %s tag only when a view is supplied", view => {
    const cursor = JSON.stringify({ ...keys, view });
    expect(feedOptions({ cursor }, view)).toEqual({ sort: "top", cursor });
    expect(feedOptions({ cursor }, view === "moderate" ? "audience" : "moderate")).toEqual({ sort: "top", cursor: null });
    expect(feedOptions({ cursor })).toEqual({ sort: "top", cursor });
  });
});

describe("closed room cursors", () => {
  it("refuses fake UUID-shaped values and accepts a complete chronological cursor", () => {
    expect(parseHistoryCursor("-".repeat(36))).toBeNull();
    expect(parseHistoryCursor(JSON.stringify({ closedAt: "2026-09-15T12:00:00+00:00", id: "-".repeat(36) }))).toBeNull();
    expect(parseHistoryCursor(JSON.stringify({ closedAt: "2026-09-15T12:00:00+00:00", id: "00000000-0000-4000-8000-000000000001" }))).not.toBeNull();
  });
});
