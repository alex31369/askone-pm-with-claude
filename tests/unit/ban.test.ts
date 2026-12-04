import { describe, expect, it } from "vitest";
import { banTimeLeft, participantBanExpiry, participantBanMessage } from "@/lib/ban";

describe("temporary ban copy", () => {
  const now = new Date("2026-09-19T12:00:00Z");

  it("reads the database expiry and describes remaining time without permanence", () => {
    const expiry = participantBanExpiry("participant_banned:2026-09-20 12:00:00+00");
    expect(expiry).toBe("2026-09-20T12:00:00.000Z");
    expect(banTimeLeft(expiry!, now)).toBe("in about 24 hours");
    expect(participantBanMessage(expiry, now)).toContain("take part again in about 24 hours");
    expect(participantBanMessage(expiry, now)).not.toMatch(/no longer|permanent|forever/i);
  });

  it("keeps a truthful fallback for a legacy refusal without an expiry", () => {
    expect(participantBanExpiry("participant_banned")).toBeNull();
    expect(participantBanMessage(null)).toContain("after the 24-hour ban ends");
  });
});
