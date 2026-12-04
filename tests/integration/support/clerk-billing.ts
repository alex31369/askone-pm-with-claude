// Clerk billing as the installed @clerk/backend returns it, from the recordings in
// tests/fixtures/clerk-billing/ (development instance; re-record with
// scripts/record-clerk-billing-fixtures.mjs, never edit). A paid organization reads the recorded
// paid subscription, whose embedded plan lacks the hidden gated slug, so only the plan list can
// grant it; any other organization reads an active subscription with no paid item, which is Free.
import recordedPlans from "../../fixtures/clerk-billing/organization-plans.json";
import recordedPaid from "../../fixtures/clerk-billing/subscription-paid.json";

export function recordedBilling(paid: ReadonlySet<string>, read: (orgId: string) => void = () => {}) {
  return {
    getOrganizationBillingSubscription: async (orgId: string) => {
      read(orgId);
      return paid.has(orgId) ? recordedPaid : { ...recordedPaid, subscriptionItems: [] };
    },
    getPlanList: async () => recordedPlans,
  };
}
