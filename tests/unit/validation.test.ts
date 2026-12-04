import { describe, expect, it } from "vitest";
import {
  MAX_QUESTION,
  MAX_QUESTION_ANSWER,
  MAX_ROOM_DESCRIPTION,
  displayName,
  questionBody,
  questionAnswer,
  roomCode,
  roomDescription,
  roomName,
  roomSchedule,
} from "@/lib/validation";

/* Shape validation. What this pins: the limits the database
   also checks, and that untrusted text stays exactly the text it was — nothing
   here strips, escapes or rewrites it, because escaping belongs to the render
   and a "cleaned" question is a lie about what someone asked. */

describe("a question", () => {
  it("takes 1 to 300 characters, trimmed", () => {
    expect(questionBody.parse("  How do you rank a roadmap?  ")).toBe(
      "How do you rank a roadmap?",
    );
    expect(questionBody.safeParse("x".repeat(MAX_QUESTION)).success).toBe(true);
    expect(questionBody.safeParse("x".repeat(MAX_QUESTION + 1)).success).toBe(false);
    expect(questionBody.safeParse("   ").success).toBe(false);
    expect(questionBody.safeParse("").success).toBe(false);
  });

  it("keeps markup as the text it is", () => {
    const attack = "<script>alert(1)</script>";
    expect(questionBody.parse(attack)).toBe(attack);
    expect(questionBody.parse("</p><img src=x onerror=alert(1)>")).toBe(
      "</p><img src=x onerror=alert(1)>",
    );
  });
});

describe("a host comment", () => {
  it("takes plain multi-line text through 1000 characters and maps empty to no answer", () => {
    expect(questionAnswer.parse("  First line\nSecond line  ")).toBe("First line\nSecond line");
    expect(questionAnswer.parse("   ")).toBeNull();
    expect(questionAnswer.safeParse("x".repeat(MAX_QUESTION_ANSWER)).success).toBe(true);
    expect(questionAnswer.safeParse("x".repeat(MAX_QUESTION_ANSWER + 1)).success).toBe(false);
  });

  it("keeps markup as text for React to escape", () => {
    expect(questionAnswer.parse("<script>alert(1)</script>")).toBe("<script>alert(1)</script>");
  });
});

describe("a display name", () => {
  it("is at most 24 characters, and empty means guest", () => {
    expect(displayName.parse("Marta")).toBe("Marta");
    expect(displayName.parse("   ")).toBeNull();
    expect(displayName.safeParse("x".repeat(25)).success).toBe(false);
  });
});

describe("a room", () => {
  it("canonicalizes Starts zones and uses compatible DST conversion", () => {
    expect(roomSchedule.parse({ startsAt: "2026-03-29T02:30", startsTz: "europe/warsaw" }))
      .toEqual({ startsAt: "2026-03-29T01:30:00.000Z", startsTz: "Europe/Warsaw" });
    expect(roomSchedule.parse({ startsAt: "2026-10-25T02:30", startsTz: "Europe/Warsaw" }))
      .toEqual({ startsAt: "2026-10-25T00:30:00.000Z", startsTz: "Europe/Warsaw" });
    expect(roomSchedule.parse({ startsAt: "2026-09-16T12:00", startsTz: "UTC" }))
      .toEqual({ startsAt: "2026-09-16T12:00:00.000Z", startsTz: "UTC" });
    expect(roomSchedule.parse({ startsAt: "", startsTz: "Europe/Warsaw" }))
      .toEqual({ startsAt: null, startsTz: null });
  });

  it.each([
    { startsAt: "2026-02-30T12:00", startsTz: "Europe/Warsaw" },
    { startsAt: "2026-09-16T12:00", startsTz: "not-a-zone" },
    { startsAt: "2026-09-16T12:00", startsTz: "" },
    { startsAt: "2026-09-16T12:00Z", startsTz: "UTC" },
    { startsAt: "2026-09-16T12:00", startsTz: "x".repeat(65) },
  ])("refuses invalid Starts metadata $startsAt / $startsTz", value => {
    expect(roomSchedule.safeParse(value).success).toBe(false);
  });

  it("takes a name of at most 80 characters", () => {
    expect(roomName.parse(" Cohort 12 ")).toBe("Cohort 12");
    expect(roomName.safeParse("x".repeat(81)).success).toBe(false);
  });

  it("takes a six-character code, however it was typed", () => {
    expect(roomCode.parse("k7qm2p")).toBe("K7QM2P");
    expect(roomCode.parse(" K7QM2P ")).toBe("K7QM2P");
    expect(roomCode.safeParse("K7QM2").success).toBe(false);
    expect(roomCode.safeParse("K7QM2PX").success).toBe(false);
    expect(roomCode.safeParse("K7QM-P").success).toBe(false);
  });

  it("takes a description of multiple lines, and empty means none", () => {
    expect(roomDescription.parse("Line one\nLine two")).toBe("Line one\nLine two");
    expect(roomDescription.parse("  Trimmed at the ends  \n")).toBe("Trimmed at the ends");
    expect(roomDescription.parse("")).toBeNull();
    expect(roomDescription.parse("   ")).toBeNull();
    expect(roomDescription.safeParse("x".repeat(MAX_ROOM_DESCRIPTION)).success).toBe(true);
    expect(roomDescription.safeParse("x".repeat(MAX_ROOM_DESCRIPTION + 1)).success).toBe(false);
  });

  it("keeps a description's markup as the text it is", () => {
    const attack = "<script>alert(1)</script>";
    expect(roomDescription.parse(attack)).toBe(attack);
  });
});
