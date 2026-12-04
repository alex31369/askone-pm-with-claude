import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

// Real public screens, shared summary and kit; Clerk rendering and session are
// mocked. Deliberately different plan allowances prove that marketing derives
// its limits. Live Clerk readiness, checkout and layout belong to browser tests.
const mocks = vi.hoisted(() => ({
  caller: vi.fn(),
  pricing: vi.fn(),
  free: { planName: "Free", openRoomLimit: 3, participantCap: 275 },
  premium: { planName: "Premium", openRoomLimit: 12, participantCap: 2500 },
}));
vi.mock("@/lib/session", () => ({ currentCaller: mocks.caller }));
vi.mock("@/lib/plan", () => ({ FREE: mocks.free, PREMIUM: mocks.premium }));
vi.mock("@clerk/nextjs", () => ({ PricingTable: mocks.pricing }));
import PricingPage, { metadata } from "@/app/pricing/page";
import { AI_MODERATION_MEASUREMENT, Landing } from "@/components/screens/Landing";
import { PlanSummary } from "@/components/screens/PlanSummary";

const text = (html: string) => html.replace(/<[^>]*>/g, "").replace(/&amp;/g, "&");
const summary = (html: string) => {
  const match = html.match(/<span data-plan-summary[^>]*>([\s\S]*?)<\/span>/);
  expect(match, "the offer must exist in server-rendered HTML").not.toBeNull();
  return text(match![1]);
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.caller.mockResolvedValue(null);
  mocks.pricing.mockImplementation(({ for: payer }: { for: string }) =>
    createElement("div", { "data-clerk-payer": payer }));
  Object.assign(mocks.free, { openRoomLimit: 3, participantCap: 275 });
  Object.assign(mocks.premium, { openRoomLimit: 12, participantCap: 2500 });
});

describe("public pricing offer", () => {
  it.each([
    ["signed out", null],
    ["administrator", { userId: "admin", orgId: "org-a", orgRole: "org:admin" }],
    ["moderator", { userId: "moderator", orgId: "org-a", orgRole: "org:moderator" }],
  ])("always mounts organization pricing for %s on /pricing", async (_role, caller) => {
    mocks.caller.mockResolvedValue(caller);
    const html = renderToStaticMarkup(await PricingPage());
    expect(html).toContain('id="pricing"');
    expect(html.match(/data-clerk-payer="organization"/g)).toHaveLength(1);
    expect(html.indexOf("data-plan-summary")).toBeLessThan(html.indexOf("data-clerk-payer"));
    expect(html).not.toContain('class="plans"');
    // The claim, not its word order: every capability is on Free. An earlier
    // version of this pinned the list in sequence and went red when the
    // sentence was reordered without changing what it promised
    // (a test that pins a phrase has not pinned the claim).
    const offer = summary(html);
    const free = offer.slice(offer.indexOf("Free includes"), offer.indexOf("What is paid is"));
    for (const capability of ["Q&A", "surveys", "projector", "moderation", "moderators"]) {
      expect(free, `${capability} must be named as included in Free`).toContain(capability);
    }
    expect(summary(html)).toContain("Premium includes the same features");
    expect(summary(html)).toMatch(/participant limits apply separately to each room/i);
    expect(summary(html)).toMatch(/no monthly participant pool or monthly reset/i);
    expect(summary(html)).toMatch(/open-room limits .* still apply/i);
    expect(html).toContain(caller ? 'href="/rooms"' : 'href="/sign-up"');
  });

  it("puts the same server offer above the landing page's organization table", async () => {
    const landing = renderToStaticMarkup(createElement(Landing, { origin: "https://askone.test" }));
    const pricing = renderToStaticMarkup(await PricingPage());
    expect(landing).toContain('id="pricing"');
    expect(landing.match(/data-clerk-payer="organization"/g)).toHaveLength(1);
    expect(landing.indexOf("data-plan-summary")).toBeLessThan(landing.indexOf("data-clerk-payer"));
    expect(summary(landing)).toBe(summary(pricing));
    // Both pricing sections tell the reader who owns the charge, and the testing policy is
    // explicit that a claim living in two places is two claims until something
    // pins that they agree. Pinned as agreement rather than as a literal, so
    // rewording it stays a one-line change while diverging does not. Filtered
    // by the vendor's name because the landing page's other fine print is
    // about cookies and has nothing to do with billing.
    const billing = (html: string) => [...html.matchAll(/<p class="lander__fine">([\s\S]*?)<\/p>/g)]
      .map(match => text(match[1])).filter(line => line.includes("Clerk"));
    expect(billing(landing), "the landing page says who handles billing").toHaveLength(1);
    expect(billing(landing), "and both pages say the same thing").toEqual(billing(pricing));
    expect(landing.match(/data-plan-summary/g)).toHaveLength(1);
    const outsideOffer = text(landing.replace(/<span data-plan-summary[^>]*>[\s\S]*?<\/span>/, ""));
    expect(outsideOffer).not.toMatch(/\b275\b|\b2,500\b|no credit card|trial clock|included in Free|Free includes/i);
  });

  it("retains Free and Premium capacity information when Clerk emits no server cards", async () => {
    mocks.pricing.mockReturnValue(null);
    for (const html of [
      renderToStaticMarkup(createElement(Landing, { origin: "https://askone.test" })),
      renderToStaticMarkup(await PricingPage()),
    ]) {
      expect(html).not.toContain("data-clerk-payer");
      const offer = summary(html);
      expect(offer).toContain("3 open rooms at a time and up to 275 participants per room");
      expect(offer).toContain("12 open rooms at a time and 2,500 participants per room");
      expect(offer).toContain("No credit card or trial clock");
    }
  });

  it("reads changed allowances and handles a singular room without hardcoded plan numbers", () => {
    Object.assign(mocks.free, { openRoomLimit: 1, participantCap: 3210 });
    Object.assign(mocks.premium, { openRoomLimit: 17, participantCap: 12345 });
    const offer = summary(renderToStaticMarkup(createElement(PlanSummary)));
    expect(offer).toContain("1 open room at a time and up to 3,210 participants per room");
    expect(offer).toContain("17 open rooms at a time and 12,345 participants per room");
    expect(offer).not.toContain("275");
    expect(offer).not.toContain("2,500");
  });

  it("derives the pricing metadata from the same allowances", () => {
    expect(metadata.description).toContain("Free: 3 open rooms, 275 participants per room");
    expect(metadata.description).toContain("Q&A and surveys");
    expect(metadata.description).toContain("Premium: up to 12 open rooms and 2,500 participants per room");
  });
});

describe("landing claims", () => {
  it("offers all three moderation modes on every plan without changing the pricing promise", () => {
    const html = renderToStaticMarkup(createElement(Landing, { origin: "https://askone.test" }));
    const ledeMarkup = html.match(/<p class="lander__lede">([\s\S]*?)<\/p>/)?.[1];
    expect(ledeMarkup, "the server-rendered hero lede").toBeDefined();
    const lede = text(ledeMarkup!);
    expect(lede).toMatch(/nobody, a person, or\s+the AI/);
    expect(lede).toMatch(/all three are on every plan, within fair use/);
    expect(lede).not.toMatch(/pay for (?:AI|moderation|moderators)/i);

    // The landing still renders the shared offer verbatim. Copy about who
    // reads first must not quietly turn a capability into something paid.
    expect(summary(html)).toBe(summary(renderToStaticMarkup(createElement(PlanSummary))));
    expect(summary(html)).toContain("What is paid is capacity and branding");
  });

  it("describes AI as a civility screen rather than a relevance judge", () => {
    const html = renderToStaticMarkup(createElement(Landing, { origin: "https://askone.test" }));
    const comparisonItems = [...html.matchAll(/<div class="compare__item">[\s\S]*?<span>([\s\S]*?)<\/span><\/div>/g)]
      .map(match => text(match[1]));
    // Scope this assertion to the AI claim. The page's survey specimens may
    // legitimately talk about topics, and matching the whole body would make
    // their copy capable of breaking an unrelated moderation contract.
    const ai = comparisonItems.find(item => /AI first pass/.test(item));
    expect(ai, "the comparison must explain the AI mode").toBeDefined();
    expect(ai).toMatch(/abuse and spam/);
    expect(ai).toMatch(/holds anything it is unsure about/);
    expect(ai).not.toMatch(/relevan|topical|(?:on|off)[ -]topic/i);
  });

  it("renders the dated classifier measurement from its one exported source", () => {
    const html = renderToStaticMarkup(createElement(Landing, { origin: "https://askone.test" }));
    const copy = text(html);
    expect(AI_MODERATION_MEASUREMENT.trim().length).toBeGreaterThan(0);
    expect(copy.split(AI_MODERATION_MEASUREMENT)).toHaveLength(2);

    // A rendered-value assertion alone would stay green if the sentence were
    // copied into JSX and the export later drifted. Pin the call site to the
    // constant without repeating its full prose in the test.
    const source = readFileSync(new URL("../../src/components/screens/Landing.tsx", import.meta.url), "utf8");
    expect(source).toContain("<LanderFine>{AI_MODERATION_MEASUREMENT}</LanderFine>");
  });

  it("describes the current moderation, survey and closed-room capabilities without the old promises", () => {
    const html = renderToStaticMarkup(createElement(Landing, { origin: "https://askone.test" }));
    const copy = text(html);
    expect(copy).toMatch(/moderator handles questions and surveys.*never open or close rooms/);
    expect(copy).toMatch(/Choose whether to hold new questions for approval.*change it mid-session/);
    expect(copy).toMatch(/ranked by the room/);
    expect(copy).toMatch(/no account and no unmuting/);
    const comparisonItems = [...html.matchAll(/<div class="compare__item">[\s\S]*?<span>([\s\S]*?)<\/span><\/div>/g)]
      .map(match => text(match[1]));
    const surveyBenefit = comparisonItems.find(item => /surveys/i.test(item));
    expect(surveyBenefit).toMatch(/surveys alongside Q&A.*reveal.*results when you choose/);
    expect(surveyBenefit!.match(/[.!?](?:\s|$)/g)).toHaveLength(1);
    expect(copy).toMatch(/After closing, the host can review.*export them as CSV/);
    expect(copy).not.toMatch(/primary key|one vote per person|everything stays|nothing expires|quizz|open[- ]text/i);
  });
});

describe("price ownership", () => {
  const currencyAmount = /\p{Sc}\s*\d|\b(?:USD|EUR|GBP|PLN)\s*\d|\b\d[\d,.]*\s*(?:USD|EUR|GBP|PLN|dollars?|euros?|pounds?)\b/iu;

  it.each(["$5/mo", "€ 10", "£9", "₹500", "₩1000", "₿0.002", "USD 15", "20 PLN", "30 euros"])(
    "recognizes a hardcoded price in %s", amount => { expect(currencyAmount.test(amount)).toBe(true); },
  );

  it("keeps hardcoded currency amounts out of application source", () => {
    const source = join(process.cwd(), "src");
    const files = (directory: string): string[] => readdirSync(directory, { withFileTypes: true })
      .flatMap(entry => entry.isDirectory() ? files(join(directory, entry.name)) : [join(directory, entry.name)])
      .filter(file => /\.(?:[cm]?[jt]sx?|css|json|svg|html?|mdx?|txt|xml|ya?ml)$/i.test(file));
    const violations = files(source).flatMap(file => readFileSync(file, "utf8").split(/\r?\n/)
      .flatMap((line, index) => currencyAmount.test(line) ? [`${relative(source, file)}:${index + 1}: ${line.trim()}`] : []));
    expect(violations).toEqual([]);
  });
});
