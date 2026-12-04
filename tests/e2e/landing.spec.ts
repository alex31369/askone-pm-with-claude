import { BASE_URL } from "./support/server";
import { expect, test } from "@playwright/test";
import { expectPlanSummary, expectPricingGeometry, expectPricingReady } from "./support/pricing";
import { expectCloudGeometry } from "./support/word-cloud";
import { HOME_TITLE, LANDING_HEADLINE, PITCH, SITE_NAME } from "../../src/lib/metadata";
import { COMPANY } from "../../src/lib/legal";

/* The front door, the pricing page and the two legal pages, as a signed-out
   visitor meets them.
 *
 * These need no account and no seed: they are the pages a stranger sees, and
 * that is the whole point of testing them in the suite that holds no secrets. */

test("the landing page makes the case to whoever is running the session", async ({ page }) => {
  await page.goto("/");

  // Not redirected to sign-in: a visitor with no account is the audience here.
  await expect(page).toHaveURL(/\/$/);
  await expect(page.locator(".lander__title")).toBeVisible();
  // The harness leaves DEMO_ROOM_CODE unset; the specimen must never invite a
  // visitor into a room that does not exist.
  const hero = page.locator(".lander__hero");
  await expect(hero.getByText(LANDING_HEADLINE, { exact: true })).toBeVisible();
  await expect(page.getByRole("img", { name: /^QR code for / })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Open the demo room" })).toHaveCount(0);
  await expect(page.getByText("Live demo room", { exact: true })).toHaveCount(0);
  await expect(page.getByText("Scan to open the demo room", { exact: true })).toHaveCount(0);
  await expect(page.getByText("Open to everyone, no account. It resets itself every few hours.", { exact: true })).toHaveCount(0);
  await expect(hero.getByText("Join code", { exact: true })).toBeVisible();
  await expect(hero).toContainText(`${BASE_URL.replace(/^https?:\/\//, "")}/r/7KQ2MX`);
  await expect(hero).toContainText("no account needed");
  await expect(hero.getByRole("link", { name: /\/r\/7KQ2MX/ })).toHaveCount(0);
  const heroCta = hero.locator(".lander__cta");
  await expect(heroCta.getByRole("link")).toHaveCount(2);
  expect(await heroCta.getByRole("link").allTextContents()).toEqual([
    "Open your first room",
    "See pricing",
  ]);

  // Who it is for — the administrator and the moderator, not the audience.
  await expect(page.getByText("Solo educators and creators")).toBeVisible();
  await expect(page.getByText("Teams running all-hands")).toBeVisible();

  // Ranking and moderation are separate: the host may choose to hold questions.
  await expect(page.getByText(/One list, ranked by the room\. The top question is the next question\./)).toBeVisible();
  // This is still the comparison's control over all three moderation modes;
  // the new hero copy must not narrow it to AI alone.
  await expect(page.locator(".compare__col--after")).toContainText(/Choose whether to hold new questions/);
  await expect(page.locator(".compare__col--after")).toContainText(/surveys/i);

  // The four practical objections, answered.
  await expect(page.getByText("Nothing to install")).toBeVisible();
  await expect(page.getByText("Made for phones and the big screen")).toBeVisible();
  await expect(page.getByText("Ready before the room fills")).toBeVisible();
  await expect(page.getByText("What the AI sees")).toBeVisible();
  // PlanSummary carries the offer once. The hero and practical answers have
  // other jobs; neither repeats capacities or a list of Free capabilities.
  await expectPlanSummary(page);
  for (const section of await page.locator(".lander__hero, .cards").all()) {
    await expect(section).not.toContainText(/participants per room|included in Free|Free plan/);
  }

  // A way in at the top of the page and again at the bottom, so a reader who
  // was convinced by the comparison does not have to scroll back for it.
  await expect(page.getByRole("link", { name: "Open your first room" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Start free" })).toHaveCount(2);
  for (const link of await page.getByRole("link", { name: "Start free" }).all()) {
    await expect(link).toHaveAttribute("href", "/sign-up");
  }
});

test("the before and after is one claim, read in two columns", async ({ page }) => {
  await page.goto("/");

  const columns = page.locator(".compare__col");
  await expect(columns).toHaveCount(2);
  await expect(columns.first()).toContainText("Today");
  await expect(columns.nth(1)).toContainText("With AskOne");

  // The "after" column is the lit one, and only one of the two may be.
  await expect(page.locator(".compare__col--after")).toHaveCount(1);
});

test("the four practical answers stack on a phone and keep two readable columns on desktop", async ({ page }) => {
  for (const width of [390, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/");
    await page.evaluate(async () => { await document.fonts.ready; });

    const section = page.locator(".lander__section").filter({
      has: page.getByRole("heading", { name: "Four things people ask before they try it.", exact: true }),
    });
    const geometry = await section.locator(".cards").evaluate((grid) => ({
      cards: [...grid.children].map((card) => {
        const box = card.getBoundingClientRect();
        return { left: box.left, right: box.right, top: box.top, bottom: box.bottom };
      }),
      clientWidth: document.documentElement.clientWidth,
      scrollWidth: document.documentElement.scrollWidth,
    }));

    expect(geometry.cards).toHaveLength(4);
    expect(geometry.scrollWidth, `${width}px page has no horizontal overflow`).toBe(geometry.clientWidth);
    for (const card of geometry.cards) {
      expect(card.left, `${width}px card begins inside the viewport`).toBeGreaterThanOrEqual(0);
      expect(card.right, `${width}px card ends inside the viewport`).toBeLessThanOrEqual(width);
    }

    const [first, second, third, fourth] = geometry.cards;
    const aligned = (a: number, b: number) => Math.abs(a - b);
    if (width === 390) {
      for (const card of [second, third, fourth]) {
        expect(aligned(card.left, first.left)).toBeLessThanOrEqual(1);
        expect(aligned(card.right, first.right)).toBeLessThanOrEqual(1);
      }
      expect(second.top).toBeGreaterThanOrEqual(first.bottom);
      expect(third.top).toBeGreaterThanOrEqual(second.bottom);
      expect(fourth.top).toBeGreaterThanOrEqual(third.bottom);
    } else {
      expect(aligned(first.top, second.top)).toBeLessThanOrEqual(1);
      expect(aligned(third.top, fourth.top)).toBeLessThanOrEqual(1);
      expect(third.top).toBeGreaterThanOrEqual(Math.max(first.bottom, second.bottom));
      expect(aligned(first.left, third.left)).toBeLessThanOrEqual(1);
      expect(aligned(second.left, fourth.left)).toBeLessThanOrEqual(1);
      expect(first.right).toBeLessThanOrEqual(second.left);
      expect(third.right).toBeLessThanOrEqual(fourth.left);
    }
  }
});

/* We compete with named products and say so in the prompt that built this page.
   The page itself names none of them: a landing page that argues with a
   competitor is a landing page about the competitor. */
test("names no competitor", async ({ page }) => {
  await page.goto("/");
  const text = (await page.textContent("body"))!.toLowerCase();
  for (const name of ["slido", "mentimeter", "pigeonhole", "vevox", "wooclap", "poll everywhere"]) {
    expect(text, name).not.toContain(name);
  }
});

test("survey specimens use real cards in both palettes without phone overflow", async ({ page }) => {
  for (const theme of ["light", "dark"] as const) {
    await page.context().addCookies([{ name: "askone-theme", value: theme, url: BASE_URL }]);
    for (const width of [320, 390, 900, 1280]) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto("/");
      const specimens = page.locator(".survey-specimens");
      await expect(specimens.locator(".survey")).toHaveCount(2);
      await expect(specimens).toContainText("What would help you take the next step?");
      await expect(specimens).toContainText("A guided walkthrough");
      await expect(specimens).toContainText("Practical examples");
      await expect(specimens).not.toContainText("Average");
      await expect(specimens.getByRole("list", { name: "Word cloud" })).toBeVisible();
      await expectCloudGeometry(page, 3);
      await expect(specimens.locator("input,button")).toHaveCount(0);
      const bounds = await specimens.locator(".survey").evaluateAll(cards => cards.map(card => {
        const box=card.getBoundingClientRect(); return { left:box.left,right:box.right,top:box.top,bottom:box.bottom };
      }));
      for (const box of bounds) { expect(box.left).toBeGreaterThanOrEqual(0); expect(box.right).toBeLessThanOrEqual(width); }
      if (width < 900) expect(bounds[1].top).toBeGreaterThanOrEqual(bounds[0].bottom);
      else {
        expect(bounds[1].top).toBeCloseTo(bounds[0].top, 0);
        expect(bounds[1].left).toBeGreaterThanOrEqual(bounds[0].right);
      }
      expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBe(width);
    }
  }
});

test("the footer reaches pricing and both legal pages from every page", async ({ page }) => {
  for (const from of ["/", "/pricing", "/terms", "/privacy"]) {
    await page.goto(from);
    const foot = page.locator(".foot");
    await expect(foot.getByRole("link", { name: "Pricing" }), from).toBeVisible();
    await expect(foot.getByRole("link", { name: "Terms of Use" }), from).toBeVisible();
    await expect(foot.getByRole("link", { name: "Privacy" }), from).toBeVisible();
    // The status page is another site, so it opens beside this one rather
    // than replacing it.
    const status = foot.getByRole("link", { name: "Status" });
    await expect(status, from).toBeVisible();
    await expect(status, from).toHaveAttribute("href", "https://staygreen.io/s/askone");
    await expect(status, from).toHaveAttribute("target", "_blank");
    await expect(status, from).toHaveAttribute("rel", /noopener/);
    await expect(foot, from).toContainText("HURYN Sp. z o.o.");
  }
});

/* The 2026-09-04 blank-table observation applies to the user-scoped variant.
   Organization pricing renders signed out; the server summary must remain
   useful independently of Clerk's client-rendered prices. No checkout occurs. */
for (const path of ["/", "/pricing"]) {
  test(`${path} shows organization pricing to a visitor without a session`, async ({ page }) => {
    await page.goto(path);
    await expectPricingReady(page);
    await expectPricingGeometry(page);
    await expect(page.locator("#pricing .plan")).toHaveCount(0);

    // Clerk gives an anonymous visitor **no control at all** — measured twice
    // on 2026-09-18 with @clerk/nextjs 7.8.2: both cards render `ready`,
    // carrying prices and zero buttons. Neither presence nor absence of a
    // Clerk button is pinned; that is Clerk's to change, and one appearing
    // would be good news rather than a regression. What is pinned is the
    // consequence for us — a price with no next step is a dead end at the one
    // moment the reader has the most intent — and it is pinned as the reach
    // rather than as an element, because each page answers it differently and
    // both answers are right: `/pricing` ends at the table and so carries a
    // button of its own, while `/` runs straight into a closing section that
    // already offers one, where a second button a heading above it would be
    // noise. Asserting a specific element here would have forced one page to
    // adopt the other's shape.
    const reach = await page.evaluate(() => {
      const table = document.querySelector("#pricing .cl-pricingTable-root")!.getBoundingClientRect();
      const below = table.bottom + window.scrollY;
      const tops = [...document.querySelectorAll("a[href='/sign-up']")]
        .map((link) => link.getBoundingClientRect().top + window.scrollY)
        .filter((top) => top >= below);
      return tops.length ? Math.round(Math.min(...tops) - below) : null;
    });
    expect(reach, `${path}: a way in below the price`).not.toBeNull();
    expect(reach!, `${path}: and within a screen of it`).toBeLessThanOrEqual(page.viewportSize()!.height);
  });

  test(`${path} serves the free offer and capacities without JavaScript`, async ({ browser }) => {
    const context = await browser.newContext({ baseURL: BASE_URL, javaScriptEnabled: false });
    try {
      const page = await context.newPage();
      await page.goto(path);
      await expectPlanSummary(page);
      await expect(page.locator("#pricing .cl-pricingTableCard")).toHaveCount(0);
    } finally { await context.close(); }
  });
}

/* The two public pages used to disagree about their own navigation: `/pricing`
   offered "Home / Your rooms" while `/` offered "Pricing / Sign in / Start
   free", so a visitor's way in vanished the moment they looked at the price.
   One component renders both now (`2026-09-04`). Docs, the legal pages and
   support had no bar at all until `2026-10-06` (owner: "All pages like privacy
   terms and docs in particular should have our header"); they get the same
   one from `PublicLayout`. The mark is the way home, so there is no Home link. */
test("every public page offers a visitor the same way in", async ({ page }) => {
  for (const path of ["/", "/pricing", "/docs", "/docs/mcp", "/privacy", "/terms", "/support"]) {
    await page.goto(path);
    const nav = page.locator(".lander__nav");
    await expect(nav.getByRole("link", { name: "AskOne", exact: true }), path).toHaveAttribute("href", "/");
    await expect(nav.getByRole("link", { name: "Sign in" }), path).toBeVisible();
    await expect(nav.getByRole("link", { name: "Start free" }), path).toBeVisible();
    // Nothing offers a signed-out visitor a console they cannot reach.
    await expect(nav.getByRole("link", { name: "Your rooms" }), path).toHaveCount(0);
    await expect(nav.getByRole("link", { name: "Home" }), path).toHaveCount(0);
    // And a page never links to itself.
    await expect(nav.getByRole("link", { name: "Pricing" }), path).toHaveCount(path === "/pricing" ? 0 : 1);
  }
});

test("the terms name the company that is party to them", async ({ page }) => {
  await page.goto("/terms");

  await expect(page.getByRole("heading", { name: "Terms of Use" })).toBeVisible();
  const text = (await page.textContent(".prose"))!;
  for (const fact of ["HURYN Sp. z o.o.", "ul. Hoża 29", "00-521", "0000893173", "7011027727"]) {
    expect(text, fact).toContain(fact);
  }
  // The plan limits stated here must be the ones the product enforces.
  expect(text).toContain("one open room at a time and up to 100 participants");
});

test("the privacy policy describes the product that was actually built", async ({ page }) => {
  await page.goto("/privacy");

  const text = (await page.textContent(".prose"))!;

  // The controller, from the register.
  for (const fact of ["HURYN Sp. z o.o.", "0000893173", "7011027727", "388627882"]) {
    expect(text, fact).toContain(fact);
  }

  // Essential cookies only, and the cookie it means by name.
  expect(text).toContain("AskOne uses essential cookies only.");
  expect(text).toContain("askone_visitor");

  // Cookieless analytics, stated as the implementation does it.
  expect(text).toContain("without cookies");

  // GDPR rights and the supervisory authority.
  expect(text).toContain("Art. 15");
  expect(text).toContain("Personal Data Protection Office");

  // The honest note about deletion: the policy must not claim a job that does
  // not run yet (nothing purges). Its neighbour is the
  // claim round 8 found: `rooms.purgeNote` is minted `null` and read by no
  // screen, so a per-room deletion date on the host's screen was a promise the
  // product never kept.
  expect(text).toContain("is not running yet");

  // Surveys store an answer against the participant (`011` stage 3) and the
  // page listed every other thing it holds. An inventory that omits one
  // category is the kind of wrong a reader cannot detect.
  expect(text).toContain("survey answers");

  // One cookie at `path: "/"` (`src/lib/visitor.ts`) means one hash across
  // every room — which is *why* `ban_participant` reaches the whole workspace.
  // The page used to claim the opposite, and the ban feature disproved it.
  // Since K1a the embed cookie is a second jar at `path: "/embed"`, so the
  // claim is per browser and per jar, and the page has to say both halves.
  expect(text).toContain("same hash in every room you act in from that browser");
  expect(text).toContain("the meeting-app cookie described below is a separate identity");

  // The participant inventory specifically — not merely the word "surveys"
  // somewhere on the page. Round 10: with only the processor and retention
  // lists pinned, the inventory could drop surveys and stay green.
  expect(text).toContain("The survey answer you pick");

  // These forbid the *promise*, not a bigram. Round 9 pinned the literal
  // "deletion date"; round 10 showed that both under- and over-shot — it missed
  // "displays the day it will be deleted" and "the rooms visited ... can be
  // linked", and it would have failed a page that honestly said "there is no
  // deletion date on any screen", i.e. rejected a correct page.
  //
  // Read this block as a tripwire, not a proof. A regex cannot parse a claim,
  // and no assertion here establishes that the page is true — only that four
  // specific falsehoods, in roughly the shapes they took before, are absent.
  // The thing that actually keeps this page honest is reading it against the
  // schema. (rounds 8–10.)
  for (const [claim, forbidden] of [
    ["a screen shows when this room will be deleted",
      /(shows?|showing|displays?|see)[^.]{0,60}(deletion date|its own date|day it will be deleted|when it will be deleted)/i],
    ["the hash cannot link rooms",
      /(cannot|can not|can't|never|no way to)[^.]{0,60}(connect|link|tie|associate)[^.]{0,40}(another room|other rooms|a second room)/i],
    ["linkable from a visit rather than an action",
      /rooms?[^.]{0,20}(visited|you visit|you open)[^.]{0,60}(linked|connected|correlat)/i],
    ["the hash is per-room", /hash[^.]{0,40}(is|are) (different|unique|separate) (in|for|per) (each|every|another) room/i],
  ] as const) {
    expect(text, claim).not.toMatch(forbidden);
  }
});

/* Two public legal documents, one of which cites the other "for the detail".
   Round 8 corrected `/privacy`'s retention promise and left `/terms` making it,
   so for one commit the pages contradicted each other and the one a reader is
   sent *to* was the corrected one. Whatever either says about retention, they
   have to say the same thing, and the shared `LEGAL_UPDATED` has to move when
   either does. (`2026-09-16`, round 9.) */
test("the terms and the privacy policy agree about retention", async ({ page }) => {
  await page.goto("/terms");
  const terms = (await page.textContent(".prose"))!;
  await page.goto("/privacy");
  const privacy = (await page.textContent(".prose"))!;

  // Both state the 30-day intent; neither promises a screen that shows a date.
  for (const [name, text] of [["terms", terms], ["privacy", privacy]] as const) {
    expect(text, name).toContain("30 days");
    expect(text, name).not.toMatch(/shows its own (deletion )?date|deletion date/i);
  }

  // Round 10 killed the first version of this: it asserted the two pages show
  // the *same* date, while both read one `LEGAL_UPDATED` constant — so equal
  // stamps are the mechanism, not evidence, and it would have stayed green
  // through the exact stale-date bug of round 9 that it was written to catch.
  // A tautology dressed as a guard is worse than no guard, because the comment
  // above it stops anyone looking.
  //
  // So: a literal, which makes *moving* the date a deliberate act — the constant
  // and this line have to change together.
  //
  // Be exact about what that does and does not buy, because the sentence that
  // used to sit here ("editing either document now fails here") is false and
  // cost this repo a release. The pin reads the rendered **date**, so editing
  // the body of either page changes nothing it can see: K7 added a whole
  // processor paragraph to `/privacy` and this stayed green on 20 September.
  // Nothing mechanical can notice a material edit — only the person making it
  // can — so the guard is the smaller one, and the habit is the rule in
  // When a claim lives in two documents, check they agree.
  const stamp = (text: string) => text.match(/Last updated (\d{1,2} \w+ \d{4})/)?.[1];
  expect(stamp(terms), "terms carry the current legal revision date").toBe("21 November 2026");
  expect(stamp(privacy), "privacy agrees with the terms revision date").toBe(stamp(terms));

  // K7's screening claim, pinned as an *agreement* rather than page by page,
  // which is the rule the block above argues for. Round 35 found `/terms` still
  // promising we never edit a name on the day the sanction started deleting
  // them; round 36 found the repair attributing the sanction to "that browser",
  // when it is keyed by token hash and one browser holds two — `askone_visitor`
  // at path `/` and `askone_embed_visitor` at `/embed` (`src/lib/visitor.ts`).
  // The leftover is the person's own accepted name on the identity the product
  // treats as someone else, which is a surprise rather than a leak; it is a
  // finding because a legal page said it, not because of what it does.
  for (const [name, text] of [["terms", terms], ["privacy", privacy]] as const) {
    expect(text, `${name} say screening runs in every room`).toMatch(/in every room, whatever (question )?moderation/i);
    expect(text, `${name} scope the sanction to the organization`).toMatch(/display names in that (organization|workspace)/i);
    // The negative is the one that catches the recurrence, and it is safe to
    // write as an absence only because the two positives above prove the
    // paragraph is present and rendered on the page being asserted.
    expect(text, `${name} do not attribute the sanction to a browser`)
      .not.toMatch(/(removes|remove) the display names that browser/i);
  }

  // Moderation is the workspace's own choice (`rooms.moderated`), not a property
  // of having an organization — so `/terms` must not describe it as something
  // every room does. Backlogged at round 10 with the trigger "the next change
  // that touches /terms"; that change landed and walked past it, so the claim is
  // pinned here rather than left to the next reader's memory.
  // Asserted as the claim, in whatever words carry it: the page has to say
  // moderation is chosen, and must not say questions are simply held.
  // Both halves of the claim, so a rewording that drops either one fails:
  // that moderation is chosen, and that a room without it exists.
  expect(terms, "terms describe moderation as chosen").toMatch(/chooses whether questions are held|moderation is a choice/i);
  // K2 gave moderation a third value and rewrote this paragraph around the
  // names: "with it off" became "With moderation off". The claim never moved —
  // the page still tells the reader what a room with no moderation does — so
  // the alternation widened rather than the page changing back. This is the
  // standing hazard of asserting prose: a pattern that fits one wording is
  // indistinguishable from one that carries the claim until somebody rewords it.
  expect(terms, "terms describe the unmoderated room too").toMatch(/with (?:it|moderation) off|without (?:it|moderation)|is not held/i);

  // Design stage D made moderation editable in every room state, and the page
  // still said the choice was made when the room was opened — false about a
  // capability the audience feels, because a question that was waiting can be
  // published by a host action this page told them could not happen
  // (round 12, `2026-09-17`; the third time `/terms` has drifted on moderation).
  // Pinned as two halves for the same reason as above: that the choice can
  // change after the room exists, and that turning it off reaches the questions
  // already waiting rather than only the ones asked next. A page that keeps the
  // first and drops the second is the version that understates what a host can
  // do to a question someone has already asked.
  expect(terms, "terms say the choice can change after the room is made")
    .toMatch(/may change it|can change it|change(?:s|d)? it at any time/i);
  expect(terms, "terms say turning moderation off reaches the waiting questions")
    .toMatch(/questions already waiting|already waiting|waiting questions/i);
});

/* The promise `/privacy` makes, checked against the browser rather than the
   prose: nothing but what the product needs to work is written to this jar.

   This asserts the **unconfigured** build, which is what the harness pins
   (`tests/e2e/support/server.ts`), and it says so rather than implying more.
   Until `2026-09-22` it checked the jar for Clarity's two cookie names without
   establishing that any Clarity script was in the build — and none was, so it
   passed against a page where Clarity has never run and would have passed
   identically had the cookieless mechanism been entirely broken. That is the
   vacuous absence the testing policy names twice: an absence is a claim only
   about a surface independently proved present.

   Where the other two halves are verified instead, because neither belongs
   here: the consent call itself — `consentv2` denying both storages, emitted
   *before* the tag, with `granted` nowhere — is pinned by
   `tests/unit/clarity.test.ts`, which needs no vendor; and the jar against a
   **running** Clarity was measured on production. Loading a third party inside the gate would make it
   a transient control, which the testing policy rates worse than an absent one.

   That production measurement is also what makes the new absence trustworthy:
   the testing policy asks that a locator be proved to find something before anything is
   read from its emptiness, and `clarity.ms` was found in exactly this way —
   in the served document — on the build where Clarity runs. */
test("loads no analytics and sets no analytics cookie on a public page", async ({ page, context }) => {
  for (const path of ["/", "/pricing", "/terms", "/privacy"]) {
    // Prove the surface before reading an absence off it: a page that 500s
    // carries no analytics either, and would satisfy every check below.
    const response = await page.goto(path);
    expect(response?.status(), `${path} renders`).toBe(200);
    expect(await page.content(), `${path} loads no analytics script`).not.toContain("clarity.ms");
  }

  const cookies = await context.cookies();
  // Clarity's two, by name — the ones its cookieless mode must never write.
  for (const name of ["_clck", "_clsk"]) {
    expect(cookies.map((c) => c.name), name).not.toContain(name);
  }

  // And there is no banner, because there is nothing to consent to.
  await expect(page.getByRole("button", { name: /accept|consent|cookies/i })).toHaveCount(0);
});

/* ── the phone ──────────────────────────────────────────────────────────── */

/* The public suite runs at a phone viewport, and the front door had never been
   looked at through one: the hero stayed two columns and the three audience
   cards stayed three, so the headline wrapped a word per line beside a marquee
   squeezed to nothing. The rules that fix it existed — inserted inside
   `@keyframes lamp-pulse`, where they were silently valid and entirely dead
   (`2026-09-04`).

   So these measure geometry rather than trusting a stylesheet loaded. */

test("the front door is one column on a phone, and never scrolls sideways", async ({ page }) => {
  await page.goto("/");

  expect(page.viewportSize()!.width).toBeLessThan(720);

  // One column: every card starts at the same x, and so does every compare
  // column. Two distinct left edges would mean the grid never collapsed.
  for (const selector of [".card", ".compare__col"]) {
    const lefts = await page
      .locator(selector)
      .evaluateAll((els) => els.map((el) => Math.round(el.getBoundingClientRect().left)));
    expect(lefts.length, selector).toBeGreaterThan(1);
    expect(new Set(lefts).size, selector).toBe(1);
  }

  // The hero stacks: the marquee sits below the title, not beside it.
  const stacked = await page.evaluate(() => {
    const title = document.querySelector(".lander__title")!.getBoundingClientRect();
    const code = document.querySelector(".marquee")!.getBoundingClientRect();
    return code.top >= title.bottom;
  });
  expect(stacked).toBe(true);

  // Nothing pushes the page sideways — the join link is the usual culprit.
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(1);
});

/* ── what a crawler and a link preview see ──────────────────────────────── */

test("the landing page carries the tags a link preview and a search result need", async ({
  page,
}) => {
  // Read the bytes a crawler receives. A DOM lookup would also see tags added
  // during hydration, which a link-preview bot never runs.
  const response = await page.request.get("/");
  expect(response.status()).toBe(200);
  const html = await response.text();
  const decode = (value: string) => value
    .replace(/&quot;/g, '"').replace(/&#x27;|&apos;/g, "'")
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
  const meta = (key: string) => {
    const tag = (html.match(/<meta[^>]*>/g) ?? [])
      .find(item => item.includes(`property="${key}"`) || item.includes(`name="${key}"`));
    const value = tag?.match(/content="([^"]*)"/)?.[1];
    return value === undefined ? undefined : decode(value);
  };
  // The title names the category the homepage competes in; the share card's
  // picture carries the headline, and its alt text says what the picture shows.
  expect(decode(html.match(/<title>([\s\S]*?)<\/title>/)?.[1] ?? "")).toBe(HOME_TITLE);
  expect(HOME_TITLE).toContain("Live Q&A");
  expect(meta("description")).toBe(PITCH);
  expect(meta("og:title")).toBe(HOME_TITLE);
  expect(meta("og:description")).toBe(PITCH);
  expect(meta("og:image:alt")).toBe(`${SITE_NAME} — ${LANDING_HEADLINE}`);
  expect(meta("og:type")).toBe("website");
  expect(meta("twitter:card")).toBe("summary_large_image");

  // An absolute og:image: a relative one is refused by most crawlers, and the
  // card then renders as a bare link.
  const image = meta("og:image");
  expect(image).toMatch(/^https?:\/\//);
  expect(meta("og:image:width")).toBe("1200");

  // And it is a real image, not a 404 the preview will quietly drop.
  expect(new URL(image!).origin).toBe(BASE_URL);
  const imageResponse = await page.request.get(image!);
  expect(imageResponse.status()).toBe(200);
  expect(imageResponse.headers()["content-type"]).toContain("image/png");
});

/* Who makes AskOne and what it is, for search engines and AI answers that read
   the served HTML and run no script: Organization, WebSite and the app, read
   off the raw response, each field one the site shows. */
test("the landing page serves the structured data that says what AskOne is and who makes it", async ({ page }) => {
  const html = await (await page.request.get("/")).text();
  const blocks = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map(match => JSON.parse(match[1]));
  expect(blocks).toHaveLength(1);
  const graph: Record<string, unknown>[] = blocks[0]["@graph"];
  const node = (type: string) => graph.find(item => item["@type"] === type) as Record<string, any>;
  const home = `${BASE_URL}/`;

  const organization = node("Organization");
  expect(organization).toMatchObject({ "@id": `${home}#organization`, name: SITE_NAME, url: home,
    parentOrganization: { name: COMPANY.name }, sameAs: ["https://github.com/phuryn/askone"] });
  expect(node("WebSite")).toMatchObject({ url: home, description: PITCH, publisher: { "@id": organization["@id"] } });
  expect(node("WebApplication")).toMatchObject({ name: SITE_NAME, url: home,
    offers: { price: "0", url: `${BASE_URL}/pricing` }, publisher: { "@id": organization["@id"] } });

  // Each URL it names answers, and the logo is an image.
  const logo = await page.request.get(organization.logo.url);
  expect(logo.status()).toBe(200);
  expect(logo.headers()["content-type"]).toContain("image/png");
  expect((await page.request.get(node("WebApplication").offers.url)).status()).toBe(200);

  // The company it names is the one the page's footer shows.
  await page.goto("/");
  await expect(page.getByRole("contentinfo")).toContainText(COMPANY.name);
});

/* A room's code is the only thing protecting it. A crawler
   that indexed one would turn an unlisted room into a search result. */
test("keeps rooms out of robots.txt and the sitemap", async ({ page }) => {
  const robots = await (await page.request.get("/robots.txt")).text();
  expect(robots).not.toContain("Disallow: /r/");
  expect(robots).toContain("Disallow: /rooms/");

  const sitemap = await (await page.request.get("/sitemap.xml")).text();
  for (const path of ["/pricing", "/terms", "/privacy"]) {
    expect(sitemap).toContain(path);
  }
  expect(sitemap).not.toContain("/r/");
});

/* The tab icon is the same class of artifact as the share card: nobody on the
   team looks at it, and the client that asks for it is not one we operate. Two
   files serve it, and both are asserted. The SVG is what a browser that reads
   one is linked to — and a browser parses a standalone SVG as strict XML, so a
   `--` inside a comment made `icon.svg` a parse error and the product had no
   favicon anywhere from the day it was drawn until `2026-09-18`, with a 200 and
   the right content type the whole time. Hence the DOMParser check: served is
   not the same as renderable. Safari reads no SVG favicon at all, and search
   engines, bookmark tools and unfurlers fetch `/favicon.ico` by convention,
   which was a 404 until the same day. */
test("serves a favicon that parses, in both formats a client may ask for", async ({ page }) => {
  await page.goto("/");

  const svgHref = await page.locator('link[rel="icon"][type="image/svg+xml"]').first().getAttribute("href");
  expect(svgHref).toMatch(/^\/icon\.svg/);

  const svg = await page.request.get(svgHref!);
  expect(svg.status()).toBe(200);
  expect(svg.headers()["content-type"]).toContain("image/svg+xml");
  const parseError = await page.evaluate((source) => {
    const doc = new DOMParser().parseFromString(source, "image/svg+xml");
    return doc.querySelector("parsererror")?.textContent ?? null;
  }, await svg.text());
  expect(parseError, "icon.svg must be well-formed XML or no browser draws it").toBeNull();

  const ico = await page.request.get("/favicon.ico");
  expect(ico.status()).toBe(200);
  expect(ico.headers()["content-type"]).toMatch(/image\/(x-icon|vnd\.microsoft\.icon)/);
  // Open the container, for the same reason the SVG is parsed: a 200 with the
  // right type and a plausible length is exactly what a truncated or
  // mis-assembled file serves. ICONDIR is reserved 0, type 1, a count; each
  // 16-byte ICONDIRENTRY carries the layer's byte length at +8 and offset at
  // +12, and the layer is either a PNG or a DIB whose header is 40 bytes.
  const bytes = await ico.body();
  expect(bytes.readUInt16LE(0), "ICONDIR reserved").toBe(0);
  expect(bytes.readUInt16LE(2), "ICONDIR type (1 = icon)").toBe(1);
  const layers = bytes.readUInt16LE(4);
  expect(layers, "favicon.ico holds at least one layer").toBeGreaterThan(0);
  for (let i = 0; i < layers; i += 1) {
    const entry = 6 + 16 * i;
    const length = bytes.readUInt32LE(entry + 8);
    const offset = bytes.readUInt32LE(entry + 12);
    expect(offset + length, `layer ${i} lies inside the file`).toBeLessThanOrEqual(bytes.length);
    const png = bytes.subarray(offset, offset + 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    const dib = bytes.readUInt32LE(offset) === 40;
    expect(png || dib, `layer ${i} starts with a PNG signature or a BITMAPINFOHEADER`).toBe(true);
  }
});
