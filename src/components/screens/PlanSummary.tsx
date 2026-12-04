import { LanderSub } from "@/components/kit";
// The same constant the line itself renders from. Quoting it by hand is how a
// marketing sentence ends up naming something the product no longer says
// (the PlanSummary receipt).
import { ROOM_OFFER } from "@/components/kit/RoomBrand";
import { FREE, PREMIUM } from "@/lib/plan";

/** The offer remains readable before Clerk's client-rendered cards load.
 * Prices belong to Clerk; these capacities come from the enforcement constants. */
export function PlanSummary() {
  return (
    <LanderSub>
      <span data-plan-summary>
        {FREE.planName} includes every feature &mdash; Q&amp;A, surveys, the projector, optional moderation
        and the moderators who do it. What is paid is capacity and branding: {FREE.planName} is {FREE.openRoomLimit}{" "}
        open {FREE.openRoomLimit === 1 ? "room" : "rooms"} at a time and up to{" "}
        {FREE.participantCap.toLocaleString("en-US")} participants per room, with a small &ldquo;{ROOM_OFFER}&rdquo; line{" "}
        on the audience&rsquo;s screens. No credit card or trial clock.{" "}
        {PREMIUM.planName} includes the same features with up to {PREMIUM.openRoomLimit} open{" "}
        {PREMIUM.openRoomLimit === 1 ? "room" : "rooms"} at a time and{" "}
        {PREMIUM.participantCap.toLocaleString("en-US")} participants per room, and replaces that line with your{" "}
        organization&rsquo;s logo above the room&rsquo;s name, on the audience&rsquo;s phones and on the wall.{" "}
        Participant limits apply{" "}
        separately to each room; there is no monthly participant pool or monthly reset, and the open-room{" "}
        limits above still apply. AI moderation is included on every plan, within fair use. One plan covers the whole organization; nobody pays per presenter.
      </span>
    </LanderSub>
  );
}
