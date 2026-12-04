// Records the two Clerk billing reads a caller with no session makes (src/lib/api-entitlements.ts)
// from the DEVELOPMENT instance, so tests/unit/api-entitlements.test.ts is fed the shape Clerk
// actually returns rather than one written in the code's expected shape (the `test-harness`
// skill, references/rules-from-bugs.md § Fixtures; 2026-11-06: hand-written fixtures matched the
// code and passed both defects).
//
//   node --env-file=.env scripts/record-clerk-billing-fixtures.mjs
//
// Refuses a production key. Needs one development organization with an active paid plan (subscribe
// it through the test-mode checkout). Identifiers that point at an organization, payer or instance
// are replaced; plan and price ids are kept, because the code matches items to the plan list by them.
import { mkdirSync, writeFileSync } from "node:fs";
import { createClerkClient } from "@clerk/backend";

const key = process.env.CLERK_SECRET_KEY ?? "";
if (!key.startsWith("sk_test_")) {
  console.error("Refusing: CLERK_SECRET_KEY is not a development key.");
  process.exit(2);
}
const clerk = createClerkClient({ secretKey: key });

const plans = await clerk.billing.getPlanList({ payerType: "org", limit: 500 });
const paidPlanIds = new Set(plans.data.filter(plan => !plan.isDefault).map(plan => plan.id));
let subscription = null;
for (const organization of (await clerk.organizations.getOrganizationList({ limit: 100 })).data) {
  const candidate = await clerk.billing.getOrganizationBillingSubscription(organization.id).catch(() => null);
  if (candidate?.status === "active" && candidate.subscriptionItems.some(item => item.status === "active" && paidPlanIds.has(item.planId))) {
    subscription = candidate;
    break;
  }
}
if (!subscription) {
  console.error("No development organization holds an active paid plan; subscribe one through the test-mode checkout first.");
  process.exit(1);
}

const plain = value => JSON.parse(JSON.stringify(value));
const withoutInstance = value => {
  if (Array.isArray(value)) return value.map(withoutInstance);
  if (value === null || typeof value !== "object") return value;
  return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, k === "instanceId" ? "ins_recorded" : withoutInstance(v)]));
};
const recordedSubscription = withoutInstance(plain(subscription));
recordedSubscription.id = "csub_recorded";
recordedSubscription.payerId = "cpayer_recorded";
recordedSubscription.subscriptionItems.forEach((item, index) => {
  item.id = `csubi_recorded_${index}`;
  item.payerId = "cpayer_recorded";
});

const out = new URL("../tests/fixtures/clerk-billing/", import.meta.url);
mkdirSync(out, { recursive: true });
writeFileSync(new URL("organization-plans.json", out), `${JSON.stringify(withoutInstance(plain(plans)), null, 2)}\n`);
writeFileSync(new URL("subscription-paid.json", out), `${JSON.stringify(recordedSubscription, null, 2)}\n`);
for (const item of recordedSubscription.subscriptionItems) {
  const listed = plans.data.find(plan => plan.id === item.planId);
  console.log(`${item.plan?.slug ?? item.planId} ${item.status}: embedded ${(item.plan?.features ?? []).map(f => f.slug).join(",")} | plan list ${listed ? listed.features.map(f => f.slug).join(",") : "(not listed)"}`);
}
console.log(`Recorded ${new Date().toISOString().slice(0, 10)} into tests/fixtures/clerk-billing/.`);
