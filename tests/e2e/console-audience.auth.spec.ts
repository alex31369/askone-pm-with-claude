import { createHash, randomUUID } from "node:crypto";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { openOrganizationProfile, readAuthSeed, signInAsHost, type TestHost } from "./support/host";
import { insert, remove, rpc, select } from "./support/seeded";
import { expectConsoleMeasure, expectReadableText } from "./support/geometry";
import { expectFooter } from "./support/footer";
import { expectTextContrast } from "./support/contrast";
import { showConsoleSection, unfoldSurveys } from "./support/host-disclosures";

/* Real Clerk development sessions, member/public pages, navigation and hosted
 * development Postgres. Fixtures supply known question statuses, vote counters
 * and surveys; they do not simulate votes or send invitations/email. The popup
 * question is written through the real anonymous participation transport. */
const seed = readAuthSeed();
const rooms: string[] = [], workspaces: string[] = [];
const PENDING = "Waiting questions belong only in the moderation queue";
const HIDDEN = "A hidden question must never reach either view";
const PINNED = "P".repeat(300);
const POPULAR = "An unpinned question with more votes";
const TIED_OLDER = "The older of two equally popular questions";
const TIED_NEWER = "The newer of two equally popular questions";
const ANSWERED = "An answered question with the most public votes";
const MODERATE_TOP = [PINNED, POPULAR, TIED_OLDER, TIED_NEWER];
const MODERATE_RECENT = [POPULAR, TIED_NEWER, PINNED, TIED_OLDER];
const SURVEY = "Which workshop examples should we revisit with the team? " + "S".repeat(135);
const DRAFT = "A second survey ready for later";
const HASH = () => createHash("sha256").update(randomUUID()).digest("hex");

async function fixture(host: TestHost = seed.hostA) {
  if (!host.orgId) throw new Error("Console audience tests require the host's test organization.");
  let [workspace] = await select("workspaces", `clerk_org_id=eq.${host.orgId}&select=id`);
  if (!workspace) {
    [workspace] = await insert("workspaces", { kind: "organization", clerk_org_id: host.orgId });
    workspaces.push(String(workspace.id));
  }
  const code = `A${randomUUID().replaceAll("-", "").slice(0, 5).toUpperCase()}`;
  const [room] = await rpc("open_room", {
    p_workspace_id: workspace.id, p_code: code, p_name: "The moderator's audience view",
    p_moderated: true, p_request_id: randomUUID(), p_participant_cap: 100, p_open_limit: 99,
  });
  rooms.push(String(room.id));
  const [actor] = await rpc("join_room", { p_room_id: room.id, p_token_hash: HASH() });
  return { id: String(room.id), code, participantId: String(actor.id) };
}

test.afterEach(async () => {
  for (const id of rooms.splice(0)) await remove("rooms", `id=eq.${id}`);
  for (const id of workspaces.splice(0)) await remove("workspaces", `id=eq.${id}`);
});

function questions(page: Page) {
  return page.locator(".panel").filter({ has: page.locator(".panel__head .panel__title").filter({ hasText: /^Questions$/ }) });
}
function surveys(page: Page) {
  return page.locator(".panel").filter({ has: page.getByRole("heading", { name: "Surveys", exact: true }) });
}
function mode(page: Page, name: "Moderate" | "Audience view") {
  return page.getByRole("navigation", { name: "Question view", exact: true }).getByRole("link", { name, exact: true });
}
function answeredMode(page: Page, count: number) {
  return page.getByRole("navigation", { name: "Question view", exact: true })
    .getByRole("link", { name: `Answered (${count})`, exact: true });
}
// In page coordinates, not the viewport's: the phone's segments are measured
// before a click that scrolls (call 3), so a viewport box from before the click
// and one from after it are not on the same axis.
async function box(locator: Locator) {
  const bounds = await locator.boundingBox(); expect(bounds).not.toBeNull();
  const scroll = await locator.page().evaluate(() => ({ x: window.scrollX, y: window.scrollY }));
  return { ...bounds!, x: bounds!.x + scroll.x, y: bounds!.y + scroll.y };
}
async function navigate(page: Page, link: Locator) {
  const href = await link.getAttribute("href"); expect(href).not.toBeNull();
  const destination = new URL(href!, page.url()).href;
  await link.click();
  // A row or header assertion before the navigation commits can observe the
  // preceding page, even when the link has already handled its click.
  await expect(page).toHaveURL(destination);
}
async function switchWithoutScroll(page: Page, link: Locator) {
  await link.evaluate(element => element.scrollIntoView({ block: "center" }));
  const before = await page.evaluate(() => window.scrollY);
  expect(before, "exercise navigation below the page top").toBeGreaterThan(100);
  await navigate(page, link);
  await expect(link).toHaveAttribute("aria-current", "page");
  await expect.poll(() => page.evaluate(previous => Math.abs(window.scrollY - previous), before),
    { message: "switching question views preserves the reader's scroll position" }).toBeLessThanOrEqual(1);
}
async function readOnlyQuestions(page: Page, expected: string[]) {
  const panel = questions(page);
  await expect(panel.locator(".qrow__text")).toHaveText(expected);
  await expect(panel.locator(".qrow__actions, .qrow .more, .qrow button:not(.vote)")).toHaveCount(0);
  await expect(panel.locator(".vote")).toHaveCount(expected.length);
  // A member's count is text, never a control (call 4, owner `2026-11-07`).
  await expect(panel.locator("button.vote")).toHaveCount(0);
  await expect(panel.locator(".vote--count")).toHaveCount(expected.length);
  await expect(page.getByText(HIDDEN, { exact: true })).toHaveCount(0);
  await expect(page.getByText(PENDING, { exact: true })).toHaveCount(0);
  await expect(page.getByLabel("Ask a question", { exact: true })).toHaveCount(0);
  await expect(mode(page, "Audience view")).toHaveAttribute("aria-current", "page");
}

async function inviteFieldGeometry(page: Page, focused: boolean, addresses: string[] = []) {
  await expect.poll(() => page.evaluate(({ focused, addresses }) => {
    const field = document.querySelector<HTMLElement>(".cl-tagInputContainer");
    const input = field?.querySelector("input");
    if (!field || !input) return ["missing Clerk multi-address field"];
    const outer = getComputedStyle(field), inner = getComputedStyle(input);
    const outerBox = field.getBoundingClientRect(), innerBox = input.getBoundingClientRect();
    const insetTop = parseFloat(outer.borderTopWidth) + parseFloat(outer.paddingTop);
    const insetBottom = parseFloat(outer.borderBottomWidth) + parseFloat(outer.paddingBottom);
    const failures: string[] = [];
    if (parseFloat(outer.borderTopWidth) < 1 || outer.borderTopStyle === "none") failures.push("container has no edge");
    if ([inner.borderTopWidth, inner.borderRightWidth, inner.borderBottomWidth, inner.borderLeftWidth].some(value => parseFloat(value) !== 0)) failures.push("inner input has a second border");
    if (inner.boxShadow !== "none" || inner.outlineStyle !== "none") failures.push("inner input has a second focus edge");
    if (inner.backgroundColor !== "rgba(0, 0, 0, 0)") failures.push("inner input is not transparent");
    if (innerBox.height < 44) failures.push("editor lost its minimum tap height");
    if (!addresses.length && (Math.abs(innerBox.top - outerBox.top - insetTop) > 1
      || Math.abs(innerBox.bottom - outerBox.bottom + insetBottom) > 1)) failures.push("empty inner input does not fill the field height");
    if (focused !== field.matches(":focus-within")) failures.push("wrong field focus state");
    const accent = outer.getPropertyValue("--amber-text").trim().slice(1).match(/../g)?.map(value => parseInt(value, 16));
    const expectedRing = focused ? `rgb(${accent?.join(", ")}) 0px 0px 0px 2px` : "none";
    if (outer.boxShadow !== expectedRing) failures.push(`container focus ring is wrong: ${outer.boxShadow}`);
    const pills = [...field.querySelectorAll<HTMLElement>(".cl-tagPillContainer")];
    if (pills.length !== addresses.length || pills.some((pill, index) => pill.textContent !== addresses[index])) failures.push("addresses did not become distinct pills");
    const contentLeft = outerBox.left + parseFloat(outer.borderLeftWidth) + parseFloat(outer.paddingLeft);
    const contentRight = outerBox.right - parseFloat(outer.borderRightWidth) - parseFloat(outer.paddingRight);
    const items = [...pills, input].map(element => element.getBoundingClientRect());
    for (const [index, item] of items.entries()) {
      if (item.left < contentLeft - 1 || item.right > contentRight + 1
        || item.top < outerBox.top + insetTop - 1 || item.bottom > outerBox.bottom - insetBottom + 1) failures.push("address/editor escapes the field");
      for (const other of items.slice(index + 1)) {
        if (item.left < other.right - 1 && item.right > other.left + 1
          && item.top < other.bottom - 1 && item.bottom > other.top + 1) failures.push("address pills overlap the editor or each other");
      }
    }
    for (const pill of pills) {
      if (pill.getBoundingClientRect().height >= innerBox.height) failures.push("address pills stretched to editor height");
      // Clerk's text primitive has only an internal generated class, not a
      // stable .cl-text hook. Measure the address text itself instead of
      // confusing a missing invented selector with clipped pixels.
      const walker = document.createTreeWalker(pill, NodeFilter.SHOW_TEXT);
      let addressNode: Node | null = null;
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        if (node.textContent === pill.textContent) { addressNode = node; break; }
      }
      if (!addressNode?.parentElement) { failures.push("address pill text is missing"); continue; }
      const label = addressNode.parentElement;
      const range = document.createRange(); range.selectNodeContents(addressNode);
      const labelBox = label.getBoundingClientRect(), pillBox = pill.getBoundingClientRect();
      if (label.scrollWidth > label.clientWidth + 1 || [...range.getClientRects()].some(rect =>
        rect.left < Math.max(labelBox.left, pillBox.left) - 1
        || rect.right > Math.min(labelBox.right, pillBox.right) + 1)) failures.push("address pill text is clipped");
    }
    return failures;
  }, { focused, addresses }), { message: "Clerk's invite container owns one edge; its empty editor fills the field and populated pills wrap beside a usable editor" }).toEqual([]);
}

async function phoneGeometry(page: Page, audience = false) {
  expect(page.viewportSize()?.width).toBe(390);
  expect(await page.evaluate(() => ({ client: document.documentElement.clientWidth, scroll: document.documentElement.scrollWidth })))
    .toEqual({ client: 390, scroll: 390 });
  // A phone's console is one section at a time (owner, `2026-11-07`, design
  // review call 3): the questions and the surveys take the same column under
  // the segments, and choosing one hides the other. Folded surveys are opened
  // first, so the cards are measured as a person who opens them sees them.
  const sections = await box(page.getByRole("group", { name: "Console section", exact: true }));
  const surveyLocator = audience ? page.getByRole("article", { name: SURVEY, exact: true }) : surveys(page);
  await showConsoleSection(page, "Surveys");
  await expect(questions(page)).toBeHidden();
  await unfoldSurveys(audience ? surveyLocator : surveys(page).locator(".survey"));
  const surveyBox = await box(surveyLocator);
  await showConsoleSection(page, "Questions");
  await expect(surveyLocator).toBeHidden();
  const questionBox = await box(questions(page));
  expect(questionBox.y).toBeGreaterThanOrEqual(sections.y + sections.height);
  expect(surveyBox.y).toBeGreaterThanOrEqual(sections.y + sections.height);
  expect(Math.abs(surveyBox.x - questionBox.x)).toBeLessThanOrEqual(1);
  expect(Math.abs(surveyBox.width - questionBox.width)).toBeLessThanOrEqual(1);

  const navigation = page.getByRole("navigation", { name: "Question view", exact: true });
  const navigationBox = await box(navigation);
  const targets = await navigation.getByRole("link").evaluateAll(elements => elements.map(element => {
    const r = element.getBoundingClientRect();
    return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height,
      client: element.clientWidth, scroll: element.scrollWidth };
  }));
  expect(targets).toHaveLength(3);
  for (const target of targets) {
    expect(target.left).toBeGreaterThanOrEqual(questionBox.x);
    expect(target.right).toBeLessThanOrEqual(questionBox.x + questionBox.width + 1);
    expect(target.height).toBeGreaterThanOrEqual(44);
    expect(target.width).toBeGreaterThanOrEqual(44);
    expect(target.scroll).toBeLessThanOrEqual(target.client + 1);
  }
  for (const [index, target] of targets.entries()) {
    for (const other of targets.slice(index + 1)) {
      expect(target.right <= other.left + 1 || other.right <= target.left + 1
        || target.bottom <= other.top + 1 || other.bottom <= target.top + 1, "segmented links overlap").toBe(true);
    }
  }
  const participant = await box(page.locator(".marquee").getByRole("link", { name: "Open as a participant", exact: true }));
  expect(participant.height).toBeGreaterThanOrEqual(44);
  expect(participant.x).toBeGreaterThanOrEqual(questionBox.x);
  expect(participant.x + participant.width).toBeLessThanOrEqual(questionBox.x + questionBox.width + 1);
  const firstRow = await box(questions(page).locator(".qrow").first());
  expect(firstRow.y).toBeGreaterThanOrEqual(navigationBox.y + navigationBox.height);
  expect(firstRow.y).toBeGreaterThanOrEqual(participant.y + participant.height);

  await showConsoleSection(page, "Surveys");
  const cards = audience ? await page.getByRole("article", { name: SURVEY, exact: true }).all() : await surveys(page).locator(".survey").all();
  expect(cards).toHaveLength(audience ? 1 : 2);
  let previousBottom = surveyBox.y;
  for (const card of cards) {
    const bounds = await box(card);
    expect(bounds.x).toBeGreaterThanOrEqual(surveyBox.x);
    expect(bounds.x + bounds.width).toBeLessThanOrEqual(surveyBox.x + surveyBox.width + 1);
    expect(bounds.y).toBeGreaterThanOrEqual(previousBottom);
    previousBottom = bounds.y + bounds.height;
    const controls = await card.locator("button, .check").evaluateAll(elements => elements
      // Closed overlays stay mounted; only a control a thumb can reach is a tap target.
      .filter(element => element.checkVisibility({ visibilityProperty: true }))
      .map(element => {
      const r = element.getBoundingClientRect();
      return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, height: r.height,
        client: element.clientWidth, scroll: element.scrollWidth };
    }));
    expect(controls.length).toBeGreaterThanOrEqual(2);
    for (const [index, control] of controls.entries()) {
      expect(control.height).toBeGreaterThanOrEqual(44);
      expect(control.left).toBeGreaterThanOrEqual(bounds.x);
      expect(control.right).toBeLessThanOrEqual(bounds.x + bounds.width + 1);
      expect(control.scroll).toBeLessThanOrEqual(control.client + 1);
      for (const other of controls.slice(index + 1)) {
        expect(control.right <= other.left + 1 || other.right <= control.left + 1
          || control.bottom <= other.top + 1 || other.bottom <= control.top + 1, "survey controls overlap").toBe(true);
      }
    }
    for (const line of await card.locator(".survey__question, .survey__label, .survey__count").evaluateAll(elements => elements.map(element => {
      const r = element.getBoundingClientRect(); return { left: r.left, right: r.right, scroll: element.scrollWidth, client: element.clientWidth };
    }))) {
      expect(line.left).toBeGreaterThanOrEqual(bounds.x);
      expect(line.right).toBeLessThanOrEqual(bounds.x + bounds.width + 1);
      expect(line.scroll).toBeLessThanOrEqual(line.client + 1);
    }
  }
  if (audience) {
    await expect(page.getByRole("button", { name: "New survey", exact: true })).toHaveCount(0);
    await expect(cards[0].getByRole("button", { name: "Answer", exact: true })).toBeDisabled();
    await showConsoleSection(page, "Questions");
    return;
  }
  // H1 moved New survey into the panel head: it precedes the cards rather than
  // following them, and it stays a full tap target inside the panel's edges.
  const create = await box(surveys(page).getByRole("button", { name: "New survey", exact: true }));
  const firstCard = await box(cards[0]);
  expect(create.y).toBeGreaterThanOrEqual(surveyBox.y);
  expect(create.y + create.height).toBeLessThanOrEqual(firstCard.y + 1);
  expect(create.x).toBeGreaterThanOrEqual(surveyBox.x);
  expect(create.x + create.width).toBeLessThanOrEqual(surveyBox.x + surveyBox.width + 1);
  expect(create.height).toBeGreaterThanOrEqual(44);
  await showConsoleSection(page, "Questions");
}

test("moderator audience view matches public ranking, hides private rows and actions, and fits beside Surveys at 390px", async ({ browser }) => {
  test.setTimeout(180_000);
  const room = await fixture();
  const at = (minute: number) => new Date(Date.UTC(2026, 8, 10, 12, minute)).toISOString();
  // Time, votes and insertion order deliberately disagree. Pending/hidden have
  // the highest votes; the answered question outranks every approved one by
  // votes and recency, while the pin outranks the popular question only in Top.
  await insert("questions", [
    { body: TIED_NEWER, status: "approved", vote_count: 5, created_at: at(4) },
    { body: HIDDEN, status: "hidden", vote_count: 200, created_at: at(8) },
    { body: ANSWERED, status: "answered", vote_count: 50, created_at: at(6) },
    { body: PINNED, status: "approved", vote_count: 2, pinned: true, created_at: at(3) },
    { body: PENDING, status: "pending", vote_count: 100, created_at: at(7) },
    { body: POPULAR, status: "approved", vote_count: 9, created_at: at(5) },
    { body: TIED_OLDER, status: "approved", vote_count: 5, created_at: at(2) },
  ].map(row => ({ room_id: room.id, participant_id: room.participantId, pinned: false, ...row })));
  const [live] = await rpc("create_survey", { p_room_id: room.id, p_question: SURVEY, p_mode: "multiple",
    p_results_public: false, p_options: ["L".repeat(80), "More hands-on examples"], p_request_id: randomUUID() });
  await rpc("launch_survey", { p_room_id: room.id, p_survey_id: live.id });
  await rpc("create_survey", { p_room_id: room.id, p_question: DRAFT, p_mode: "single",
    p_results_public: false, p_options: ["First option", "Second option"], p_request_id: randomUUID() });
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  try {
    const moderator = await context.newPage();
    await signInAsHost(moderator, seed.moderator.email); await moderator.goto(`/rooms/${room.code}`);
    await moderator.setViewportSize({ width: 3840, height: 2160 });
    await expectConsoleMeasure(moderator);
    for (const width of [390, 768]) {
      await moderator.setViewportSize({ width, height: 900 });
      await expectReadableText(moderator, ".qrow__text", PINNED);
    }
    await moderator.setViewportSize({ width: 1280, height: 900 });
    await expect(mode(moderator, "Moderate")).toHaveAttribute("aria-current", "page");
    await expect(questions(moderator).locator(".qrow__text")).toHaveText([PENDING, ...MODERATE_TOP]);
    await expect(moderator.getByText(ANSWERED, { exact: true })).toHaveCount(0);
    await expect(moderator.getByText(HIDDEN, { exact: true })).toHaveCount(0);
    const pending = questions(moderator).locator(".qrow").filter({ hasText: PENDING });
    await expect(pending.getByRole("button", { name: "Approve", exact: true })).toBeVisible();
    await expect(pending.getByRole("button", { name: "More actions", exact: true })).toBeVisible();

    await navigate(moderator, answeredMode(moderator, 1));
    await expect(answeredMode(moderator, 1)).toHaveAttribute("aria-current", "page");
    const answered = questions(moderator).locator(".qrow").filter({ hasText: ANSWERED });
    await expect(questions(moderator).locator(".qrow__text")).toHaveText([ANSWERED]);
    await expect(answered.getByRole("button", { name: "Mark unanswered", exact: true })).toBeVisible();
    await navigate(moderator, mode(moderator, "Moderate"));

    await switchWithoutScroll(moderator, mode(moderator, "Audience view"));
    await readOnlyQuestions(moderator, MODERATE_TOP);
    await expect(questions(moderator).locator(".panel__head")).toHaveCount(1);
    await expect(questions(moderator).locator(".vote b")).toHaveText(["2", "9", "5", "5"]);

    const participantLink = moderator.locator(".marquee").getByRole("link", { name: "Open as a participant", exact: true });
    await expect(participantLink).toHaveAttribute("href", new RegExp(`/r/${room.code}$`));
    await expect(participantLink).toHaveAttribute("target", "_blank");
    expect(await select("participants", `room_id=eq.${room.id}&select=id`)).toHaveLength(1);
    const popup = moderator.waitForEvent("popup");
    // The room page's cookie bootstrap is sent from a mount effect, so its
    // answer means React has hydrated. Clicking Recent before that lands on
    // server HTML and does nothing: on a slow run the click came 0.33s early
    // and no request for Recent was ever made (L35 gate, `2026-12-02`).
    const hydrated = moderator.context().waitForEvent("response", response => response.request().method() === "POST"
      && new URL(response.url()).pathname === `/r/${room.code}/participate`
      && (response.request().postData() ?? "").includes('"action":"prepare"'));
    await participantLink.click();
    const audience = await popup;
    await expect(audience).toHaveURL(new RegExp(`/r/${room.code}$`));
    await expect(audience.locator(".qrow__text")).toHaveText(MODERATE_TOP);
    await expect(audience.getByLabel("Ask a question", { exact: true })).toBeEnabled();
    await hydrated;
    await audience.getByRole("tab", { name: "Recent", exact: true }).click();
    await expect(audience).toHaveURL(new RegExp(`/r/${room.code}\\?sort=recent&view=audience$`));
    await expect(audience.locator(".qrow__text")).toHaveText(MODERATE_RECENT);
    await moderator.goto(`/rooms/${room.code}?view=audience&sort=recent`);
    await readOnlyQuestions(moderator, MODERATE_RECENT);

    await moderator.setViewportSize({ width: 390, height: 844 });
    await phoneGeometry(moderator, true);
    await switchWithoutScroll(moderator, mode(moderator, "Moderate"));
    expect(new URL(moderator.url()).searchParams.get("sort")).toBe("recent");
    await expect(questions(moderator).locator(".qrow__text")).toHaveText([PENDING, ...MODERATE_RECENT]);
    await expect(moderator.getByText(ANSWERED, { exact: true })).toHaveCount(0);
    await expect(moderator.getByText(HIDDEN, { exact: true })).toHaveCount(0);
    await phoneGeometry(moderator);

    // This public tab shares the moderator's browser cookies. Its own pending
    // question must still stay out of the member audience filter.
    const ownPending = "My participant cookie must not change the member audience filter";
    await audience.getByLabel("Ask a question", { exact: true }).fill(ownPending);
    const saved = audience.waitForResponse(response => response.request().method() === "POST"
      && new URL(response.url()).pathname === `/r/${room.code}/participate`
      && response.request().postDataJSON()?.action === "ask");
    await audience.getByRole("button", { name: "Ask", exact: true }).click();
    expect((await saved).status()).toBe(200);
    await expect(audience.locator(".qrow").filter({ hasText: ownPending })).toContainText("only you can see it");
    await moderator.bringToFront();
    await moderator.reload();
    await expect(moderator.getByText(ownPending, { exact: true })).toBeVisible();
    await navigate(moderator, mode(moderator, "Audience view"));
    await readOnlyQuestions(moderator, MODERATE_RECENT);
    await expect(moderator.getByText(ownPending, { exact: true })).toHaveCount(0);
    await showConsoleSection(moderator, "Surveys");
    const preview = moderator.getByRole("article", { name: SURVEY, exact: true });
    await expect(preview.getByRole("button", { name: "Close survey", exact: true })).toHaveCount(0);
    await expect(preview.getByRole("button", { name: "Answer", exact: true })).toBeDisabled();
    await expect(moderator.getByText(DRAFT, { exact: true })).toHaveCount(0);
    await expect(preview).toContainText("Waiting for answers");
    await rpc("set_survey_results_public", { p_room_id: room.id, p_survey_id: live.id, p_public: true });
    // A reload starts the phone console on its first section again.
    await moderator.reload();
    await showConsoleSection(moderator, "Surveys");
    await expect(preview).toContainText("Results appear after you answer");
    await expect(preview.locator(".survey__result")).toHaveCount(0);
    await rpc("close_survey", { p_room_id: room.id, p_survey_id: live.id });
    await moderator.reload();
    await showConsoleSection(moderator, "Surveys");
    await expect(preview).toContainText("Results shared with the room");
    await expect(preview.locator(".survey__result")).toHaveCount(2);
    expect(await select("participants", `room_id=eq.${room.id}&select=id`)).toHaveLength(2);
  } finally { await context.close(); }
});

test("audience pagination filters before the 50-row boundary and preserves view, sort and same-mode cursor", async ({ browser }) => {
  test.setTimeout(180_000);
  const room = await fixture();
  const approved = Array.from({ length: 57 }, (_, index) => `Public question ${String(index + 1).padStart(2, "0")}`);
  const rows = approved.flatMap((body, index) => [
    { body: `Pending interleaved question ${index + 1}`, status: "pending", vote_count: 1000,
      created_at: new Date(Date.UTC(2026, 8, 10) - index * 2_000).toISOString() },
    { body, status: "approved", vote_count: 57 - index,
      created_at: new Date(Date.UTC(2026, 8, 10) - index * 2_000 - 1_000).toISOString() },
  ]);
  await insert("questions", rows.map(row => ({ room_id: room.id, participant_id: room.participantId, ...row })));
  const context = await browser.newContext();
  try {
    const page = await context.newPage(); await signInAsHost(page, seed.moderator.email);
    await page.goto(`/rooms/${room.code}?view=audience&sort=recent`);
    await readOnlyQuestions(page, approved.slice(0, 50));
    const next = questions(page).getByRole("link", { name: "Next questions", exact: true });
    const nextUrl = new URL((await next.getAttribute("href"))!, page.url());
    expect(nextUrl.searchParams.get("view")).toBe("audience");
    expect(nextUrl.searchParams.get("sort")).toBe("recent");
    expect(nextUrl.searchParams.get("cursor")).toBeTruthy();
    await navigate(page, next);
    await readOnlyQuestions(page, approved.slice(50));
    await expect(questions(page).getByRole("link", { name: "Next questions", exact: true })).toHaveCount(0);
    await expect(questions(page).locator(".feed-end")).toContainText("every question visible to the room");
    const secondPage = page.url();
    const sameMode = mode(page, "Audience view");
    expect(new URL((await sameMode.getAttribute("href"))!, page.url()).searchParams.get("cursor"))
      .toBe(nextUrl.searchParams.get("cursor"));
    await navigate(page, sameMode);
    expect(page.url()).toBe(secondPage);
    await readOnlyQuestions(page, approved.slice(50));
    const first = questions(page).getByRole("link", { name: "First questions", exact: true });
    const firstUrl = new URL((await first.getAttribute("href"))!, page.url());
    expect(firstUrl.searchParams.get("view")).toBe("audience");
    expect(firstUrl.searchParams.get("sort")).toBe("recent");
    expect(firstUrl.searchParams.has("cursor")).toBe(false);
    await navigate(page, first);
    await readOnlyQuestions(page, approved.slice(0, 50));
    await expect(questions(page).locator(".feed-end")).toHaveCount(0);
    await navigate(page, questions(page).getByRole("link", { name: "Next questions", exact: true }));
    await navigate(page, mode(page, "Moderate"));
    expect(new URL(page.url()).searchParams.has("cursor")).toBe(false);
    expect(new URL(page.url()).searchParams.get("sort")).toBe("recent");
    await expect(questions(page).locator(".qrow__text")).toHaveText(rows.slice(0, 50).map(row => row.body));
    await navigate(page, mode(page, "Audience view"));
    expect(new URL(page.url()).searchParams.has("cursor")).toBe(false);
    await readOnlyQuestions(page, approved.slice(0, 50));
  } finally { await context.close(); }
});

test("a retained audience Top cursor cannot hide pending questions after a URL change to Moderate", async ({ browser }) => {
  test.setTimeout(180_000);
  const room = await fixture();
  const approved = Array.from({ length: 51 }, (_, index) => `Top audience question ${String(index + 1).padStart(2, "0")}`);
  await insert("questions", [
    { body: PENDING, status: "pending", vote_count: 0 },
    ...approved.map((body, index) => ({ body, status: "approved", vote_count: 51 - index })),
  ].map(row => ({ room_id: room.id, participant_id: room.participantId, ...row })));
  const context = await browser.newContext();
  try {
    const page = await context.newPage(); await signInAsHost(page, seed.moderator.email);
    await page.goto(`/rooms/${room.code}?sort=top`);
    await expect(questions(page).locator(".qrow__text").first()).toHaveText(PENDING);
    await navigate(page, mode(page, "Audience view"));
    await readOnlyQuestions(page, approved.slice(0, 50));
    await navigate(page, questions(page).getByRole("link", { name: "Next questions", exact: true }));
    await readOnlyQuestions(page, approved.slice(50));

    // Replay the page-two cursor literally; the mode link normally removes it.
    // In Top this audience boundary is after the entire pending bucket.
    const rewritten = new URL(page.url());
    const cursor = rewritten.searchParams.get("cursor");
    expect(cursor).toBeTruthy();
    rewritten.searchParams.set("view", "moderate");
    await page.goto(rewritten.href);
    expect(new URL(page.url()).searchParams.get("cursor")).toBe(cursor);
    await expect(mode(page, "Moderate")).toHaveAttribute("aria-current", "page");
    await expect(questions(page).locator(".qrow__text")).toHaveText([PENDING, ...approved.slice(0, 49)]);
    await expect(page.getByText(PENDING, { exact: true })).toBeVisible();
  } finally { await context.close(); }
});

test("Clerk owns organization settings and invitations; custom pages follow exact permissions", async ({ browser }) => {
  test.setTimeout(180_000);
  const room = await fixture();
  const adminContext = await browser.newContext(), moderatorContext = await browser.newContext();
  try {
    const admin = await adminContext.newPage(), moderator = await moderatorContext.newPage();
    await signInAsHost(admin, seed.hostA.email);
    await expectFooter(admin);
    const profile = admin.locator(".cl-organizationProfile-root");
    const dashboardUrl = admin.url();
    await expect(profile).toHaveCount(0);
    const workspaceName = admin.locator(".cl-organizationSwitcherTrigger .cl-organizationPreviewMainIdentifier");
    await expect(workspaceName).toContainText(/\S/);
    await expect(workspaceName).not.toHaveText(/^(Organization|Workspace)$/);
    await openOrganizationProfile(admin);
    await expect(profile).toBeVisible();
    await expect(admin).toHaveURL(dashboardUrl);
    await admin.locator(".cl-modalCloseButton").click();
    await expect(profile).toHaveCount(0);
    await expectFooter(admin);
    for (const theme of ["dark", "light"]) {
      await adminContext.addCookies([{ name: "askone-theme", value: theme, url: new URL(admin.url()).origin }]);
      // Reload to clear Clerk's in-memory pills and render the cookie's palette
      // before measuring the actual modal. Opening it preserves the dashboard.
      await admin.reload();
      await expect(admin.locator("html")).toHaveAttribute("data-theme", theme);
      await expect(profile).toHaveCount(0);
      await openOrganizationProfile(admin);
      await expect(profile).toBeVisible();
      await expect(admin).toHaveURL(/\/rooms$/);
      await profile.getByRole("button", { name: "Members", exact: true }).click();
      await admin.locator(".cl-membersPageInviteButton").click();
      const inviteInput = admin.locator(".cl-tagInputContainer input");
      await expect(inviteInput).toBeVisible();
      // The invite screen may autofocus. Blur before reading its idle edge;
      // focusing the real editor afterwards must move the ring to its parent.
      await inviteInput.evaluate(element => element.blur());
      await inviteFieldGeometry(admin, false);
      const inviteField = admin.locator(".cl-tagInputContainer");
      await test.info().attach(`invite-${theme}-empty-idle`, { body: await inviteField.screenshot(), contentType: "image/png" });
      await inviteInput.focus();
      await inviteFieldGeometry(admin, true);
      await test.info().attach(`invite-${theme}-empty-focused`, { body: await inviteField.screenshot(), contentType: "image/png" });
      // Exercise Clerk's real multi-address parsing without submitting any
      // invitation. The .invalid recipients cannot be mistaken for real mail.
      const addresses = ["first@example.invalid", "second@example.invalid", "third@example.invalid", "fourth@example.invalid"];
      await inviteInput.fill(addresses[0]); await inviteInput.press(",");
      await inviteInput.fill(addresses[1]); await inviteInput.press("Enter");
      await inviteInput.evaluate((element, pasted) => {
        const clipboardData = new DataTransfer(); clipboardData.setData("text/plain", pasted);
        element.dispatchEvent(new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }));
      }, addresses.slice(2).join("\n"));
      await inviteFieldGeometry(admin, true, addresses);
      // Measure the loaded text nodes against Clerk's actual translucent pill
      // and modal backgrounds, not just the pair of CSS tokens. No mail is sent.
      for (const address of addresses) await expectTextContrast(inviteField.getByText(address, { exact: true }));
      const submit = admin.locator(".cl-formButtonPrimary");
      await expect(submit).toHaveCSS("background-color", "rgb(255, 179, 56)");
      await expect(submit).toHaveCSS("color", "rgb(26, 18, 0)");
      await test.info().attach(`invite-${theme}-populated`, { body: await inviteField.screenshot(), contentType: "image/png" });
      await admin.setViewportSize({ width: 390, height: 844 });
      await inviteFieldGeometry(admin, true, addresses);
      await test.info().attach(`invite-${theme}-populated-phone`, { body: await inviteField.screenshot(), contentType: "image/png" });
      await inviteInput.evaluate(element => element.blur());
      await inviteFieldGeometry(admin, false, addresses);
      for (const address of addresses) await expectTextContrast(inviteField.getByText(address, { exact: true }));
      await admin.setViewportSize({ width: 1280, height: 900 });
      await admin.locator(".cl-modalCloseButton").click();
      await expect(profile).toHaveCount(0);
      await expect(admin).toHaveURL(/\/rooms$/);
      await expectFooter(admin);
    }
    // Inspect the redirect itself: following it and seeing 200 cannot prove
    // the old route is a permanent redirect rather than another settings page.
    const legacy = await admin.request.get("/rooms/members", { maxRedirects: 0 });
    expect(legacy.status()).toBe(308);
    expect(new URL(legacy.headers().location, admin.url()).pathname).toBe("/rooms");
    await admin.goto("/rooms/members");
    await expect(admin).toHaveURL(/\/rooms$/);
    const retired = await admin.request.get("/rooms/settings", { maxRedirects: 0 });
    expect(retired.status()).toBe(308);
    expect(new URL(retired.headers().location, admin.url()).pathname).toBe("/rooms");
    await admin.goto(`/rooms/${room.code}`);
    const consoleUrl = admin.url();
    await openOrganizationProfile(admin);
    await expect(profile).toBeVisible();
    await expect(admin).toHaveURL(consoleUrl);
    await admin.locator(".cl-modalCloseButton").click();
    await expect(profile).toHaveCount(0);

    await signInAsHost(moderator, seed.moderator.email);
    await expect(moderator.getByRole("button", { name: "Settings", exact: true })).toHaveCount(0);
    await expect(moderator.getByRole("link", { name: "Invite moderator", exact: true })).toHaveCount(0);
    await moderator.goto(`/rooms/${room.code}`);
    await expect(moderator.getByRole("button", { name: "Settings", exact: true })).toHaveCount(0);
    await openOrganizationProfile(moderator);
    const moderatorProfile = moderator.locator(".cl-organizationProfile-root");
    await expect(moderatorProfile.getByRole("button", { name: "Organization logo", exact: true })).toHaveCount(0);
    await expect(moderatorProfile.getByRole("button", { name: "API tokens", exact: true })).toHaveCount(0);
    await moderator.locator(".cl-modalCloseButton").click();
    const deniedSettings = await moderator.request.get("/rooms/settings", { maxRedirects: 0 });
    expect(deniedSettings.status()).toBe(308);
    expect(new URL(deniedSettings.headers().location, moderator.url()).pathname).toBe("/rooms");
    const deniedLegacy = await moderator.request.get("/rooms/members", { maxRedirects: 0 });
    expect(deniedLegacy.status()).toBe(308);
    expect(new URL(deniedLegacy.headers().location, moderator.url()).pathname).toBe("/rooms");
    expect((await moderator.request.get("/rooms/members")).status()).toBe(200);
    const deniedPage = await moderator.goto("/rooms/settings");
    expect(deniedPage?.status()).toBe(200);
    await expect(moderator).toHaveURL(/\/rooms$/);
    await expect(moderator.getByLabel("Moderator email", { exact: true })).toHaveCount(0);
    await expect(moderator.locator(".cl-organizationProfile-root")).toHaveCount(0);
  } finally { await adminContext.close(); await moderatorContext.close(); }
});
