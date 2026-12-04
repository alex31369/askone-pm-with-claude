import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const mock = vi.hoisted(() => ({ subscription: vi.fn(), plans: vi.fn(), client: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@clerk/nextjs/server", () => ({ clerkClient: mock.client }));
import { apiEntitlements, clearPlanListCache, organizationPlanFeatures, subscriptionEntitlements } from "@/lib/api-entitlements";
import { FREE, PREMIUM } from "@/lib/plan";
// Recorded from Clerk's development instance on 2026-11-07 by scripts/record-clerk-billing-fixtures.mjs.
// Re-record rather than edit: a fixture written in the code's expected shape passes the defect it
// exists to catch (`test-harness` skill, references/rules-from-bugs.md § Fixtures).
import recordedPlans from "../fixtures/clerk-billing/organization-plans.json";
import recordedPaid from "../fixtures/clerk-billing/subscription-paid.json";

const plans = organizationPlanFeatures(recordedPlans)!;
const paidItem = recordedPaid.subscriptionItems[0];
const withItems = (...items: unknown[]) => ({ ...recordedPaid, subscriptionItems: items });
// Clerk marks the ITEM canceled and leaves the subscription active until the paid period ends.
const canceled = (periodEnd: number | null) => ({ ...paidItem, status: "canceled", canceledAt: paidItem.periodStart, periodEnd });
const features = ["rooms_10", "participants_1000", "branding", "ai_questions_10000"];

beforeEach(() => {
  vi.clearAllMocks();
  clearPlanListCache();
  mock.subscription.mockResolvedValue(recordedPaid);
  mock.plans.mockResolvedValue(recordedPlans);
  mock.client.mockResolvedValue({ billing: { getOrganizationBillingSubscription: mock.subscription, getPlanList: mock.plans } });
});
afterEach(() => { vi.useRealTimers(); });

describe("Clerk organization billing for a caller with no session", () => {
  it("is fed a recording whose paid item embeds only the plan's visible features", () => {
    expect(paidItem.status).toBe("active");
    expect(paidItem.plan.features.map(feature => feature.slug)).not.toContain("ai_questions_10000");
    expect(plans.get(paidItem.planId)).toEqual(expect.arrayContaining(features));
  });

  it("yields the paid entitlements through the plan list, matched by plan id", () => {
    expect(subscriptionEntitlements(recordedPaid, plans)).toEqual(PREMIUM);
  });

  it("keeps a canceled item until periodEnd and loses it at periodEnd", () => {
    const end = paidItem.periodEnd;
    expect(subscriptionEntitlements(withItems(canceled(end)), plans, end - 1)).toEqual(PREMIUM);
    expect(subscriptionEntitlements(withItems(canceled(end)), plans, end)).toEqual(FREE);
    expect(subscriptionEntitlements(withItems(canceled(null)), plans, end - 1)).toEqual(FREE);
  });

  // Review round 2, `2026-11-07`: a real cancel also carries an upcoming Free
  // item, which no recording holds yet. Whether Clerk omits its plan or period
  // or sends null, the paid period still counts. Re-record when one exists.
  it("keeps the canceled paid item when the upcoming item omits its plan and period", () => {
    const end = paidItem.periodEnd;
    const upcoming = { status: "upcoming" };
    expect(subscriptionEntitlements(withItems(canceled(end), upcoming), plans, end - 1)).toEqual(PREMIUM);
    expect(subscriptionEntitlements(withItems(canceled(end), { ...upcoming, planId: null, periodEnd: null }), plans, end - 1)).toEqual(PREMIUM);
    expect(subscriptionEntitlements(withItems(canceled(end), upcoming), plans, end)).toEqual(FREE);
  });

  it("reads the resolved organization's subscription and the organization plan list above the default page size", async () => {
    expect(await apiEntitlements("org_owning_workspace")).toEqual(PREMIUM);
    expect(mock.subscription).toHaveBeenCalledWith("org_owning_workspace");
    expect(mock.plans).toHaveBeenCalledWith({ payerType: "org", limit: 500 });
  });

  it("caches the plan list for five minutes and never caches a failed read", async () => {
    vi.useFakeTimers({ now: new Date("2026-11-07T00:00:00Z"), toFake: ["Date"] });
    await apiEntitlements("org_a");
    await apiEntitlements("org_b");
    expect(mock.plans).toHaveBeenCalledTimes(1);
    vi.setSystemTime(new Date("2026-11-07T00:05:00Z"));
    await apiEntitlements("org_a");
    expect(mock.plans).toHaveBeenCalledTimes(2);

    clearPlanListCache();
    mock.plans.mockRejectedValueOnce(new Error("unavailable")).mockResolvedValueOnce({ data: "not a list" });
    expect(await apiEntitlements("org_a")).toEqual(FREE);
    expect(await apiEntitlements("org_a")).toEqual(FREE);
    expect(await apiEntitlements("org_a")).toEqual(PREMIUM);
    expect(mock.plans).toHaveBeenCalledTimes(5);
  });

  it.each(features)("maps the independent feature %s through entitlementsFrom", feature => {
    const result = subscriptionEntitlements(recordedPaid, new Map([[paidItem.planId, [feature]]]));
    expect(result).toEqual({ ...FREE, ...(feature === "rooms_10" ? { planName: "Premium", openRoomLimit: 10 }
      : feature === "participants_1000" ? { planName: "Premium", participantCap: 1000 }
      : feature === "branding" ? { branding: true } : { aiQuestionLimit: 10000 }) });
  });

  it("unions the active items' plans and grants nothing for unknown plans, user plans or unknown slugs", () => {
    const three = new Map([["cplan_a", ["rooms_10"]], ["cplan_b", ["branding"]], ["cplan_c", features]]);
    expect(subscriptionEntitlements(withItems({ ...paidItem, planId: "cplan_a" }, { ...paidItem, planId: "cplan_b" },
      { ...paidItem, planId: "cplan_c", status: "upcoming" }), three))
      .toEqual({ ...FREE, planName: "Premium", openRoomLimit: 10, branding: true });
    expect(subscriptionEntitlements(recordedPaid, new Map())).toEqual(FREE);
    expect(subscriptionEntitlements(recordedPaid, new Map([[paidItem.planId, ["Premium", "unknown", "everything_in_the_free_plan"]]]))).toEqual(FREE);
    const userPlan = organizationPlanFeatures({ data: [{ id: paidItem.planId, forPayerType: "user", features: features.map(slug => ({ slug })) }] })!;
    expect(subscriptionEntitlements(recordedPaid, userPlan)).toEqual(FREE);
  });

  it.each([undefined, null, {}, { status: "active", items: [paidItem] }, withItems({ status: "active" }),
    withItems({ ...paidItem, status: "future_status" }), withItems({ ...paidItem, planId: null }),
    withItems({ ...paidItem, status: "past_due" }), withItems({ ...paidItem, status: "ended" }),
    { ...recordedPaid, status: "ended" }, { ...recordedPaid, status: "past_due" }])
  ("fails toward Free for a missing, inactive or unknown subscription shape %#", value => {
    expect(subscriptionEntitlements(value, plans)).toEqual(FREE);
  });

  it("refuses a plan list that is not the paginated organization list", () => {
    expect(organizationPlanFeatures(recordedPlans.data)).toBeNull();
    expect(organizationPlanFeatures({ data: [{ id: "cplan_x" }] })).toBeNull();
  });

  it("fails toward Free on SDK construction and either API error", async () => {
    mock.subscription.mockRejectedValueOnce(new Error("unavailable"));
    expect(await apiEntitlements("org_test")).toEqual(FREE);
    clearPlanListCache();
    mock.plans.mockRejectedValueOnce(new Error("unavailable"));
    expect(await apiEntitlements("org_test")).toEqual(FREE);
    mock.client.mockRejectedValueOnce(new Error("configuration"));
    expect(await apiEntitlements("org_test")).toEqual(FREE);
  });
});
