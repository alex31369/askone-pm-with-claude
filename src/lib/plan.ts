/* What the caller's plan allows.

   Member entitlements come from the Clerk session; bearer
   API writes read active organization subscription features from Clerk's
   Backend API. Neither uses our database as a subscription store. Gate on
   **features**, not on plan names: a plan
   can be renamed, repackaged or split, and a feature is the thing the product
   actually needs to know about.

   The numbers those features stand for live here, in one table, because two
   places have to agree on them — the screen that tells a host what they may do,
   and the transaction that refuses when they exceed it (`src/lib/rooms.ts` →
   `open_room`). A limit written twice is a limit that will disagree with
   itself.

   Pure, and free of Clerk: `entitlementsFrom` is a function of a feature test,
   so the unit suite holds the whole table without a key and the authenticated
   harness can substitute a plan without a checkout. */

/** The feature slugs this product gates on. They must exist **on the Premium
 *  plan in Clerk, spelled exactly like this.** Clerk generates a feature's slug
 *  from its name once, when the feature is created, and a rename keeps it; only
 *  editing the slug changes it, which silently drops every paying organization
 *  to Free. So check or set the slug before saving a new feature, and never
 *  edit a gated one (owner, `2026-11-07`).
 *
 *  A caller holding neither is on Free, which is the safe direction: a missing
 *  or misspelled feature can only ever *lower* what someone may do. */
export const FEATURE_ROOMS_10 = "rooms_10";
export const FEATURE_PARTICIPANTS_1000 = "participants_1000";
export const FEATURE_BRANDING = "branding";
export const FEATURE_AI_QUESTIONS_10000 = "ai_questions_10000";

export type Entitlements = {
  /** What the workspace bar shows. Not a gate — the features are the gate. */
  planName: string;
  /** How many rooms may be open in one workspace at the same time. */
  openRoomLimit: number;
  /** How many participants one room admits. */
  participantCap: number;
  /** Daily UTC allowance stamped onto an AI-moderated room by a verified
   * member session. Never displayed as plan copy. */
  aiQuestionLimit: number;
  branding: boolean;
};

/** Free is one room at a time and 100 participants. */
export const FREE: Entitlements = {
  planName: "Free",
  openRoomLimit: 1,
  participantCap: 100,
  aiQuestionLimit: 1000,
  branding: false,
};

/** Premium is ten open rooms and 1,000 participants in each. */
export const PREMIUM: Entitlements = {
  planName: "Premium",
  openRoomLimit: 10,
  participantCap: 1000,
  aiQuestionLimit: 10000,
  branding: true,
};

/** Answers "does this caller hold that feature?" — `has({ feature })`, or a
 *  fixture in a test. */
export type HasFeature = (feature: string) => boolean;

/** All three features are independent on purpose: a plan may grant the rooms
 *  without the participants, and the caller gets exactly what it holds rather
 *  than the nearest named tier. The plan *name* is cosmetic and follows the
 *  larger capacity feature; branding alone does not change the displayed tier. */
export function entitlementsFrom(has: HasFeature): Entitlements {
  const rooms = has(FEATURE_ROOMS_10);
  const participants = has(FEATURE_PARTICIPANTS_1000);

  return {
    planName: rooms || participants ? PREMIUM.planName : FREE.planName,
    openRoomLimit: rooms ? PREMIUM.openRoomLimit : FREE.openRoomLimit,
    participantCap: participants ? PREMIUM.participantCap : FREE.participantCap,
    aiQuestionLimit: has(FEATURE_AI_QUESTIONS_10000) ? PREMIUM.aiQuestionLimit : FREE.aiQuestionLimit,
    branding: has(FEATURE_BRANDING),
  };
}
