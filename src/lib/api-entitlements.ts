import "server-only";
import { clerkClient } from "@clerk/nextjs/server";
import { z } from "zod";
import { entitlementsFrom, FREE, type Entitlements } from "./plan";

// A caller with no session (an API token, the host MCP) has no has(), so it reads the owning
// organization's subscription and takes each kept item's slugs from the ORGANIZATION PLAN LIST by
// plan id. Never from the item's embedded plan.features: that copy carries only publicly visible
// features, and recorded from the development instance on 2026-11-07 it lacked ai_questions_10000,
// so every bearer call on a paid workspace got Free's AI allowance. A canceled item keeps its plan
// until periodEnd, because a cancel ends at the period's end. (`clerk-production` skill,
// references/organizations-and-billing.md § In code; fixtures: tests/fixtures/clerk-billing/.)
// Installed @clerk/backend returns camelCase resources, not webhook JSON.
const subscriptionShape = z.object({
  status: z.enum(["active", "past_due", "canceled", "ended", "abandoned", "incomplete"]),
  subscriptionItems: z.array(z.object({
    status: z.enum(["active", "past_due", "canceled", "ended", "abandoned", "incomplete", "upcoming"]),
    // nullish, not nullable: a canceled subscription also carries an upcoming
    // Free item, recorded nowhere yet; a field it omits must not turn the whole
    // subscription into Free (review round 2, `2026-11-07`).
    planId: z.string().nullish(),
    periodEnd: z.number().nullish(),
  })),
});
const planListShape = z.object({
  data: z.array(z.object({
    id: z.string(),
    forPayerType: z.enum(["org", "user"]),
    features: z.array(z.object({ slug: z.string() })),
  })),
});

/** Organization plan id → the feature slugs the plan list gives it. */
export type PlanFeatures = ReadonlyMap<string, readonly string[]>;

export function organizationPlanFeatures(value: unknown): PlanFeatures | null {
  const parsed = planListShape.safeParse(value);
  if (!parsed.success) return null;
  return new Map(parsed.data.data
    .filter(plan => plan.forPayerType === "org")
    .map(plan => [plan.id, plan.features.map(feature => feature.slug)]));
}

export function subscriptionEntitlements(value: unknown, plans: PlanFeatures, now = Date.now()): Entitlements {
  const parsed = subscriptionShape.safeParse(value);
  if (!parsed.success || parsed.data.status !== "active") return { ...FREE };
  const features = new Set(parsed.data.subscriptionItems
    .filter(item => item.status === "active" || (item.status === "canceled" && item.periodEnd != null && item.periodEnd > now))
    .flatMap(item => (item.planId == null ? undefined : plans.get(item.planId)) ?? []));
  return entitlementsFrom(feature => features.has(feature));
}

// The plan list changes only when someone edits plans in the Dashboard, so a few minutes of
// staleness is the price of one Backend API call per bearer request instead of two. A failed
// read is never cached; the page size defaults to 10, so the limit stays above the plan count.
const PLAN_LIST_TTL_MS = 5 * 60_000;
let planListCache: { readAt: number; plans: PlanFeatures } | null = null;

export function clearPlanListCache() { planListCache = null; }

async function cachedOrganizationPlans(billing: { getPlanList(params: { payerType: "org"; limit: number }): Promise<unknown> }) {
  if (planListCache && Date.now() - planListCache.readAt < PLAN_LIST_TTL_MS) return planListCache.plans;
  const plans = organizationPlanFeatures(await billing.getPlanList({ payerType: "org", limit: 500 }));
  if (!plans) throw new Error("Unexpected Clerk plan list shape");
  planListCache = { readAt: Date.now(), plans };
  return plans;
}

export async function apiEntitlements(orgId: string): Promise<Entitlements> {
  try {
    const { billing } = await clerkClient();
    const [subscription, plans] = await Promise.all([
      billing.getOrganizationBillingSubscription(orgId),
      cachedOrganizationPlans(billing),
    ]);
    return subscriptionEntitlements(subscription, plans);
  } catch { return { ...FREE }; }
}
