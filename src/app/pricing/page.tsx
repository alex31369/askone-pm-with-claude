import type { Metadata } from "next";
import { PricingTable } from "@clerk/nextjs";
import {
  Btn,
  Lander,
  LanderCta,
  LanderFine,
  LanderHead,
  LanderSection,
  Screen,
} from "@/components/kit";
import { PlanSummary } from "@/components/screens/PlanSummary";
import { SiteNav } from "@/components/screens/SiteNav";
import { FREE, PREMIUM } from "@/lib/plan";
import { currentCaller } from "@/lib/session";

/** Derived from the enforcement constants, like everything else on this page:
 *  a share card quoting a capacity the product does not enforce is the same
 *  defect as a price literal, one surface further out. No amount appears. */
const OFFER =
  `${FREE.planName}: ${FREE.openRoomLimit} open ${FREE.openRoomLimit === 1 ? "room" : "rooms"}, ` +
  `${FREE.participantCap.toLocaleString("en-US")} participants per room, Q&A and surveys. ` +
  `${PREMIUM.planName}: up to ${PREMIUM.openRoomLimit} open ${PREMIUM.openRoomLimit === 1 ? "room" : "rooms"} ` +
  `and ${PREMIUM.participantCap.toLocaleString("en-US")} participants per room.`;

export const metadata: Metadata = {
  title: "Pricing",
  description: OFFER,
  alternates: { canonical: "/pricing" },
};

/** Plans and prices come from Clerk Billing. The organization is the payer,
 * so both public pricing surfaces always use `for="organization"`.
 *
 * The blank signed-out table found on 2026-09-04 was generalized too far: the
 * default user-scoped variant still waits for plan data, but the organization
 * variant renders both plan cards, with prices, to a visitor with no session
 * (measured with @clerk/nextjs 7.8.2 on 2026-09-18). It needs no signed-out
 * replacement. What it renders no trace of is a *control* — see the call to
 * action below. Clerk's cards render on the client; PlanSummary keeps the offer
 * and the enforced capacities in the server HTML without duplicating a price. */
export const dynamic = "force-dynamic";

export default async function PricingPage() {
  const caller = await currentCaller();

  return (
    <Screen>
      <Lander>
        <SiteNav signedIn={!!caller} current="pricing" />

        <LanderSection id="pricing">
          <LanderHead>Start free. Grow when you need to.</LanderHead>
          <PlanSummary />
          <PricingTable for="organization" />
          {/* Clerk renders no control for a visitor with no session (measured
              2026-09-18), so the next step is ours. A member already has one —
              Clerk's own card — and is sent to their rooms instead. */}
          <LanderCta>
            <Btn variant="primary" tap href={caller ? "/rooms" : "/sign-up"}>
              {caller ? "Go to your rooms" : "Start free"}
            </Btn>
          </LanderCta>
          <LanderFine>
            Plans apply to your organization. Prices, payment and cancellation are handled by Clerk.
          </LanderFine>
        </LanderSection>
      </Lander>
    </Screen>
  );
}
