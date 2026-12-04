import { describe, expect, it } from "vitest";
import {
  FEATURE_PARTICIPANTS_1000,
  FEATURE_ROOMS_10,
  FEATURE_BRANDING,
  FEATURE_AI_QUESTIONS_10000,
  FREE,
  PREMIUM,
  entitlementsFrom,
} from "@/lib/plan";

/* The plan table, held whole and without a Clerk key (`src/lib/plan.ts`).

   the authorization model says entitlements come from the Clerk session and that we
   gate on **features**, not plan names. What that leaves us to prove here is
   that the mapping from features to numbers is the one the plans promise,
   and — more importantly — that a caller holding nothing gets Free rather than
   getting everything. */

const holding = (...features: string[]) => (feature: string) => features.includes(feature);

describe("entitlementsFrom", () => {
  it("gives Free to a caller holding no features at all", () => {
    expect(entitlementsFrom(holding())).toEqual(FREE);
  });

  it("is Free at one open room and 100 participants", () => {
    expect(FREE.openRoomLimit).toBe(1);
    expect(FREE.participantCap).toBe(100);
  });

  it("is Premium at ten open rooms and 1,000 participants", () => {
    expect(PREMIUM.openRoomLimit).toBe(10);
    expect(PREMIUM.participantCap).toBe(1000);
  });

  it("gives Premium to a caller holding both features", () => {
    expect(entitlementsFrom(holding(FEATURE_ROOMS_10, FEATURE_PARTICIPANTS_1000, FEATURE_BRANDING, FEATURE_AI_QUESTIONS_10000))).toEqual(PREMIUM);
  });

  /* The two features are independent on purpose: a plan may be repackaged to
     grant one and not the other, and the caller should then get exactly what
     they hold rather than the nearest named tier. */
  it("grants the rooms without the participants, and the other way round", () => {
    const roomsOnly = entitlementsFrom(holding(FEATURE_ROOMS_10));
    expect(roomsOnly.openRoomLimit).toBe(PREMIUM.openRoomLimit);
    expect(roomsOnly.participantCap).toBe(FREE.participantCap);

    const peopleOnly = entitlementsFrom(holding(FEATURE_PARTICIPANTS_1000));
    expect(peopleOnly.openRoomLimit).toBe(FREE.openRoomLimit);
    expect(peopleOnly.participantCap).toBe(PREMIUM.participantCap);
  });

  /* The safety property. A dashboard misconfiguration, a renamed feature or a
     Clerk outage that answers "no" to everything must cost a customer some of
     what they paid for — never hand a free account somebody else's limits. */
  it("fails towards Free: an unknown feature grants nothing", () => {
    expect(entitlementsFrom(holding("unlimited", "up_to_100_rooms", "everything"))).toEqual(FREE);
  });

  /* The slugs are Clerk's, generated from each feature's display name when it
     was created, and the Free plan carries its own pair. Neither of Free's may be mistaken for a
     grant — matching `rooms_1` or `up_to_100_participants_room` as though they
     were entitlements would hand every free account the paid limits. */
  it("treats the Free plan's own feature slugs as no grant at all", () => {
    expect(entitlementsFrom(holding("rooms_1", "up_to_100_participants_room"))).toEqual(FREE);
  });

  /* Pinned as literals because they are a contract with a dashboard no test can
     read. Clerk generates a slug from the feature's display name once, at
     creation; a rename keeps it (owner, 2026-11-07), but editing the slug
     itself silently drops every paying account back to Free. If one of these
     has to change, it changes here and in Clerk together. */
  it("gates on exactly the two slugs the Premium plan must carry", () => {
    expect(FEATURE_BRANDING).toBe("branding");
    expect(entitlementsFrom(holding("branding")).branding).toBe(true);
    expect(entitlementsFrom(holding(FEATURE_ROOMS_10, FEATURE_PARTICIPANTS_1000)).branding).toBe(false);
    expect(FEATURE_ROOMS_10).toBe("rooms_10");
    expect(FEATURE_PARTICIPANTS_1000).toBe("participants_1000");
    expect(FEATURE_AI_QUESTIONS_10000).toBe("ai_questions_10000");
    expect(entitlementsFrom(holding(FEATURE_AI_QUESTIONS_10000)).aiQuestionLimit).toBe(10_000);
    expect(entitlementsFrom(holding("ai_questions_10_000")).aiQuestionLimit).toBe(1_000);
  });

  /* `moderators` is a bullet on the Premium plan card, not a gate: moderation
     comes with being an organization, and no code reads that slug. If it should
     become a gate, this test is the one that has to change first. */
  it("does not gate anything on the `moderators` feature", () => {
    expect(entitlementsFrom(holding("moderators"))).toEqual(FREE);
  });

  it("never returns a limit below Free, whatever it is asked", () => {
    for (const has of [holding(), holding("nonsense"), holding(FEATURE_ROOMS_10)]) {
      const result = entitlementsFrom(has);
      expect(result.openRoomLimit).toBeGreaterThanOrEqual(FREE.openRoomLimit);
      expect(result.participantCap).toBeGreaterThanOrEqual(FREE.participantCap);
    }
  });

  it("names the plan after what is held, so the bar never over-promises", () => {
    expect(entitlementsFrom(holding()).planName).toBe("Free");
    expect(entitlementsFrom(holding(FEATURE_ROOMS_10)).planName).toBe("Premium");
  });
});
