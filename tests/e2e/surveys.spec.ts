import { randomUUID } from "node:crypto";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { insert, remove, rpc, select } from "./support/seeded";
import { BASE_URL } from "./support/server";
import { expectScaleResults, expectSurveyResults } from "./support/survey-results";

/* Real phone browser, visitor cookie, Next transport and development Postgres.
 * The host is a fixture invoking the production RPCs. One test holds a real
 * answer request to observe optimistic UI and poll suspension; no response or
 * answer is fabricated. Workspaces and their cascading data belong to this file. */
const owned: string[] = [];
const QUESTION = "Which topic should we cover next?";
const THANKS = "Thanks — the results are hidden unless the host shares them";

async function fixture({ resultsPublic = false, mode = "single", question = QUESTION, options = ["Design", "Delivery"],
  kind = "choice", scores, correctPosition, lowLabel, highLabel }: {
  resultsPublic?: boolean; mode?: string; question?: string; options?: string[]; kind?: string;
  scores?: number[]; correctPosition?: number; lowLabel?: string; highLabel?: string;
} = {}) {
  const [workspace] = await insert("workspaces", { kind: "organization", clerk_org_id: `org_e2e_survey_${randomUUID()}` });
  owned.push(String(workspace.id));
  const code = `S${randomUUID().replaceAll("-", "").slice(0, 5).toUpperCase()}`;
  const [room] = await rpc("open_room", { p_workspace_id: workspace.id, p_code: code, p_name: "Survey workshop", p_moderated: false, p_participant_cap: 100, p_open_limit: 1 });
  const [survey] = await rpc("create_survey", { p_room_id: room.id, p_question: question, p_mode: mode, p_results_public: resultsPublic, p_options: options, p_request_id: randomUUID(),
    p_kind: kind, p_scores: scores, p_correct_position: correctPosition, p_rating_min_label: lowLabel, p_rating_max_label: highLabel });
  const choices = await select("survey_options", `survey_id=eq.${survey.id}&select=id,label&order=position`);
  await rpc("launch_survey", { p_room_id: room.id, p_survey_id: survey.id });
  return { code, roomId: String(room.id), surveyId: String(survey.id), question,
    options: choices.map(o => ({ id: String(o.id), label: String(o.label) })) };
}
test.afterEach(async () => { for (const id of owned.splice(0)) await remove("workspaces", `id=eq.${id}`); });

function survey(page: Page, question = QUESTION) { return page.getByRole("article", { name: question, exact: true }); }
function choice(page: Page, label: string, question = QUESTION) {
  return survey(page, question).locator(".survey__option").filter({ hasText: label });
}
async function choose(page: Page, label: string, role: "radio" | "checkbox" = "radio", question = QUESTION) {
  const row = choice(page, label, question);
  await row.locator(".check").click();
  await expect(row.getByRole(role)).toBeChecked();
}
function answered(page: Page) {
  return page.waitForResponse(response => response.request().method() === "POST"
    && new URL(response.url()).pathname.endsWith("/participate") && response.request().postDataJSON()?.action === "answer");
}
async function submit(page: Page, surveyId: string, question = QUESTION) {
  const sent = answered(page);
  await survey(page, question).getByRole("button", { name: "Answer", exact: true }).click();
  const response = await sent;
  expect(response.status()).toBe(200);
  const body = await response.json();
  expect(Object.keys(body).sort()).toEqual(["ok", "survey"]);
  expect(body).toMatchObject({ ok: true, survey: { id: surveyId, question } });
  return body.survey;
}
async function box(locator: Locator) {
  const bounds = await locator.boundingBox(); expect(bounds).not.toBeNull(); return bounds!;
}
async function surveyPayload(page: Page, path: string, surveyId: string) {
  // Read the actual server-component transport using this browser's cookies;
  // hiding bars in the DOM would not prove that totals stayed off the wire.
  const response = await page.request.get(path, { headers: { RSC: "1" } });
  expect(response.status()).toBe(200);
  expect(response.headers()["content-type"]).toContain("text/x-component");
  const body = await response.text();
  expect(body).toContain(surveyId);
  return body;
}
async function expectNoLiveResults(page: Page, path: string, surveyId: string, question = QUESTION) {
  await expect(survey(page, question).locator(".survey__bar, .survey__count, .survey__summary")).toHaveCount(0);
  expect(await surveyPayload(page, path, surveyId)).not.toMatch(/"(?:respondents|count)":/);
}

// Found by reading a 390px capture, and only visible there: the disabled Answer
// control was a wide grey oblong with grey text in its left corner, three rows
// above the ask box, which is a wide grey oblong with grey text in its left
// corner. One is a button and one is a text input, and on a phone they read the
// same — a person tries to type their answer into the survey's primary control.
// The cause is the kit, not this screen: `.btn` set `align-items` and no
// `justify-content`, so a button sized by its own content looked centred and a
// stretched one put its label in the corner. `.survey__foot` is a column flex,
// which stretches it.
//
// Asserted as geometry on the real control rather than as `justify-content`,
// because the claim is about what the person sees. The first expectation is
// there so the second cannot pass for free: if Answer ever stops being full
// width the measurement is no longer about a stretched button, and this should
// fail and be read rather than quietly agree.
for (const range of [5, 10]) test(`rating 1–${range} uses stored scores on the phone and closes onto the projector`, async ({ page, browser }) => {
  const scores = Array.from({ length: range }, (_, index) => index + 1);
  const room = await fixture({ kind: "rating", options: scores.map(String), scores, resultsPublic: true,
    lowLabel: "<script>Low</script>", highLabel: "Very useful" });
  const context = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
  try {
    const wall = await context.newPage();
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`/r/${room.code}`);
    await wall.goto(`/r/${room.code}/projector`);
    await expectNoLiveResults(page, `/r/${room.code}`, room.surveyId);
    await expectNoLiveResults(wall, `/r/${room.code}/projector`, room.surveyId);
    await expect(survey(page, room.question).locator("script")).toHaveCount(0);
    await choose(page, `${range} — Very useful`);
    await submit(page, room.surveyId, room.question);
    await expect(survey(page, room.question).locator(".meter__value")).toHaveText(`${range.toFixed(1)} of ${range}`);
    // On a phone a rating's distribution reads across one row (call 3,
    // owner `2026-11-07`); the wall keeps its rows, checked below.
    await expectScaleResults(page, 1);
    await expect(survey(page, room.question).locator(".survey__step--mine")).toHaveCount(1);
    await wall.reload();
    await expectNoLiveResults(wall, `/r/${room.code}/projector`, room.surveyId);
    await rpc("close_survey", { p_room_id: room.roomId, p_survey_id: room.surveyId });
    await expect(survey(wall, room.question).locator(".meter__value")).toHaveText(`${range.toFixed(1)} of ${range}`, { timeout: 15_000 });
    await expectSurveyResults(wall);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  } finally { await context.close(); }
});

for (const resultsPublic of [false, true]) test(`quiz closure exposes a card and key only with public results (${resultsPublic})`, async ({ page, browser }) => {
  const room = await fixture({ options: ["Mercury", "Venus"], correctPosition: 1, resultsPublic });
  const context = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
  try {
    const wall = await context.newPage();
    await page.goto(`/r/${room.code}`); await wall.goto(`/r/${room.code}/projector`);
    for (const surface of [page, wall]) {
      await expect(surface.getByText("Correct answer", { exact: true })).toHaveCount(0);
      expect(await surveyPayload(surface, new URL(surface.url()).pathname, room.surveyId)).not.toMatch(/"(?:answerKey|correctOptionId)":/);
    }
    await choose(page, "Venus"); await submit(page, room.surveyId, room.question);
    await expect(choice(page, "Venus")).toContainText("Your choice");
    expect(await surveyPayload(page, `/r/${room.code}`, room.surveyId)).not.toMatch(/"(?:answerKey|correctOptionId)":/);
    await rpc("close_survey", { p_room_id: room.roomId, p_survey_id: room.surveyId });
    for (const surface of [page, wall]) {
      const card = survey(surface, room.question);
      await expect(card.locator("input, button")).toHaveCount(0);
      if (resultsPublic) {
        await expect(choice(surface, "Mercury")).toContainText("Correct answer", { timeout: 15_000 });
        await expect(card).toContainText("0 of 1 chose the correct answer");
        await expectSurveyResults(surface);
      } else {
        await expect(card).toHaveCount(0, { timeout: 15_000 });
        const response = await surface.request.get(new URL(surface.url()).pathname, { headers: { RSC: "1" } });
        expect(await response.text()).not.toContain(room.surveyId);
      }
    }
    if (resultsPublic) await expect(choice(page, "Venus")).toContainText("Your choice");
    await expect(wall.getByText("Your choice", { exact: true })).toHaveCount(0);
  } finally { await context.close(); }
});

test("the survey's Answer keeps its label in the middle of a button it does not fill", async ({ page }) => {
  const room = await fixture();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/r/${room.code}`);
  await expect(survey(page, room.question).getByRole("button", { name: "Answer", exact: true })).toBeVisible();

  const measured = await survey(page, room.question).getByRole("button", { name: "Answer", exact: true }).evaluate((button) => {
    const box = button.getBoundingClientRect();
    const range = document.createRange();
    range.selectNodeContents(button);
    const label = range.getBoundingClientRect();
    // One reading, one layout.
    return { slack: box.width - label.width, lean: (label.left - box.left) - (box.right - label.right) };
  });

  expect(measured, "the survey's Answer control").not.toBeNull();
  expect(measured!.slack, "Answer is stretched well past its own label").toBeGreaterThan(80);
  expect(Math.abs(measured!.lean), "and the label sits in the middle of it").toBeLessThanOrEqual(1);
});

test("a private answer is optimistic, pauses polling and keeps its tick after the next snapshot at 390px", async ({ page }) => {
  const room = await fixture({ question: "Which " + "long topic ".repeat(16) + "next?", options: ["A".repeat(80), "Delivery"] });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/r/${room.code}`);
  const card = survey(page, room.question);
  await expect(card).toBeVisible();
  const cardBox = await box(card);
  const rows = await card.locator(".survey__option").all();
  let previousBottom = 0;
  for (const row of rows) {
    const bounds = await box(row);
    expect(bounds.height).toBeGreaterThanOrEqual(44);
    expect(bounds.x).toBeGreaterThanOrEqual(cardBox.x);
    expect(bounds.x + bounds.width).toBeLessThanOrEqual(cardBox.x + cardBox.width + 1);
    expect(bounds.y).toBeGreaterThanOrEqual(previousBottom);
    previousBottom = bounds.y + bounds.height;
  }
  expect((await box(card.getByRole("button", { name: "Answer", exact: true }))).height).toBeGreaterThanOrEqual(44);
  expect(await page.evaluate(() => ({ client: document.documentElement.clientWidth, scroll: document.documentElement.scrollWidth }))).toEqual({ client: 390, scroll: 390 });
  await expect(card.locator(".survey__bar")).toHaveCount(0);
  await choose(page, room.options[0].label, "radio", room.question);

  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  await page.route(`**/r/${room.code}/participate`, async route => { await held; await route.continue(); });
  const pollRequests: string[] = [];
  page.on("request", request => {
    // A poll is `router.refresh()`: an RSC GET of the page itself. The Live and
    // Answered tabs are `<Link>`s to the same pathname, and Next prefetches them
    // on its own schedule — under load, inside this window (gate 1 of release K1
    // caught both tabs' prefetches here). A prefetch carries its own header.
    const headers = request.headers();
    const prefetch = "next-router-prefetch" in headers || "next-router-segment-prefetch" in headers;
    if (request.method() === "GET" && new URL(request.url()).pathname === `/r/${room.code}` && headers["rsc"] === "1" && !prefetch) pollRequests.push(request.url());
  });
  const sent = answered(page);
  await card.getByRole("button", { name: "Answer", exact: true }).click();
  try {
    await expect(choice(page, room.options[0].label, room.question)).toContainText("Your choice");
    // Deliberately cross the real five-second refresh boundary while the POST
    // is held. A stale poll would overwrite this optimistic answer.
    const before = pollRequests.length;
    await page.waitForTimeout(5_500);
    expect(pollRequests).toHaveLength(before);
    expect(await select("survey_answers", `survey_id=eq.${room.surveyId}&select=option_id`)).toEqual([]);
  } finally { release(); }
  expect((await sent).status()).toBe(200);
  await expect(card).toContainText(THANKS);
  await page.waitForResponse(response => response.request().method() === "GET"
    && new URL(response.url()).pathname === `/r/${room.code}` && response.request().headers()["rsc"] === "1", { timeout: 15_000 });
  await expect(choice(page, room.options[0].label, room.question)).toContainText("Your choice");
  await page.reload();
  await expect(choice(page, room.options[0].label, room.question)).toContainText("Your choice");
  await expect(survey(page, room.question).locator(".survey__bar")).toHaveCount(0);
  await expect(page.getByLabel("Ask a question")).toBeEnabled();
});

test("revealed live results require answering; closed results reach nonrespondents and the projector", async ({ page, browser }) => {
  const room = await fixture({ resultsPublic: true, mode: "multiple", options: ["Design", "Delivery", "Discovery"] });
  const projectorContext = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
  try {
    const projector = await projectorContext.newPage();
    const reader = await projectorContext.newPage();
    await reader.setViewportSize({ width: 390, height: 844 });
    await page.goto(`/r/${room.code}`);
    await projector.goto(`/r/${room.code}/projector`);
    await reader.goto(`/r/${room.code}`);
    await expectNoLiveResults(page, `/r/${room.code}`, room.surveyId);
    await expectNoLiveResults(reader, `/r/${room.code}`, room.surveyId);
    await expectNoLiveResults(projector, `/r/${room.code}/projector`, room.surveyId);
    // A wall showing a revealed survey with no bars has to say why, or it reads
    // as broken. The phone does not need the line: it has an Answer button.
    await expect(survey(projector, room.question)).toContainText("The results go up when the survey closes.");
    await expect(survey(page, room.question)).not.toContainText("The results go up when the survey closes.");
    await expect(survey(page, room.question).getByRole("button", { name: "Answer", exact: true })).toBeDisabled();
    await choose(page, "Design", "checkbox"); await choose(page, "Delivery", "checkbox");

    // Hold every non-prefetch RSC refresh after the answer. The bars below can
    // therefore come only from the survey carried by the POST response, never
    // from the old five-second poll or RoomPage's reconciliation refresh.
    let releaseRefresh!: () => void;
    const refreshGate = new Promise<void>(resolve => { releaseRefresh = resolve; });
    let refreshHeld = false;
    const refreshPattern = `**/r/${room.code}*`;
    await page.route(refreshPattern, async route => {
      const request = route.request();
      const headers = request.headers();
      const prefetch = "next-router-prefetch" in headers || "next-router-segment-prefetch" in headers;
      if (request.method() === "GET" && new URL(request.url()).pathname === `/r/${room.code}`
        && headers["rsc"] === "1" && !prefetch) {
        refreshHeld = true;
        await refreshGate;
      }
      // The `finally` below releases the gate and unroutes in the same tick, so
      // Playwright can dispose this route while the handler is still parked on
      // `refreshGate`; the resumed `continue()` then throws "Route is already
      // handled" and, because the navigation never completes, the page under
      // test answers 404 — which reads as a product defect and is not one.
      // Swallowing it cannot hide a real failure: every claim this test makes
      // is established inside the `try`, and a request that genuinely failed to
      // continue fails the assertion that awaited it.
      await route.continue().catch(() => {});
    });
    try {
      const returned = await submit(page, room.surveyId, room.question);
      // `mine` is a set. SQL aggregates it with `order by a.option_id` (every
      // survey migration since `20260916111649`), so its sequence is by UUID
      // and not by the option's display position — and the UI only ever asks
      // whether an id is in it. Pinning the sequence passes or fails on which
      // UUID happened to sort first, which is a property of the fixture rather
      // than of the product. Assert the membership instead.
      expect([...returned.mine].sort()).toEqual([room.options[0].id, room.options[1].id].sort());
      expect(returned).toMatchObject({
        disclosure: { state: "visible", aggregate: { respondents: 1 } } });
      await expect.poll(() => refreshHeld).toBe(true);
      await expect(survey(page, room.question)).toContainText("1 answered");
      await expect(choice(page, "Design")).toContainText("100%");
      await expect(choice(page, "Delivery")).toContainText("100%");
      await expect(survey(page, room.question)).toContainText("of respondents");
    } finally {
      releaseRefresh();
      await page.unroute(refreshPattern);
    }
    expect(await surveyPayload(page, `/r/${room.code}`, room.surveyId)).toContain('"respondents":1');
    await page.reload();
    await expect(survey(page, room.question).locator(".survey__summary")).toHaveText("1 answered · Percentages are of respondents");
    await expectSurveyResults(page);
    await reader.reload(); await projector.reload();
    await expectNoLiveResults(reader, `/r/${room.code}`, room.surveyId);
    await expectNoLiveResults(projector, `/r/${room.code}/projector`, room.surveyId);
    // Even a browser that answered cannot lend its visitor identity to the wall.
    expect(await surveyPayload(page, `/r/${room.code}/projector`, room.surveyId)).not.toMatch(/"(?:respondents|count)":/);
    await rpc("close_survey", { p_room_id: room.roomId, p_survey_id: room.surveyId });
    for (const surface of [page, reader, projector]) {
      const card = survey(surface, room.question);
      await expect(card).toContainText("Closed", { timeout: 15_000 });
      await expect(card.locator(".survey__bar")).toHaveCount(3);
      await expect(card.locator(".survey__summary")).toHaveText("1 answered · Percentages are of respondents");
      await expectSurveyResults(surface);
      await expect(card.locator("input, button")).toHaveCount(0);
      // The promise is kept and withdrawn: the wall now has the totals, so the
      // line that said they were coming must not still be sitting under them.
      await expect(card).not.toContainText("The results go up when the survey closes.");
    }
    expect(await surveyPayload(reader, `/r/${room.code}`, room.surveyId)).toContain('"respondents":1');
    await expect(choice(page, "Design")).toContainText("Your choice");
    await expect(reader.getByText("Your choice", { exact: true })).toHaveCount(0);
    await expect(projector.getByText("Your choice", { exact: true })).toHaveCount(0);
  } finally { await projectorContext.close(); }
});

test("the private projector prompts phones, uses only five questions, and the latest private close hides every survey", async ({ page }) => {
  const room = await fixture({ resultsPublic: true });
  await rpc("close_survey", { p_room_id: room.roomId, p_survey_id: room.surveyId });
  const [latest] = await rpc("create_survey", { p_room_id: room.roomId, p_question: "Latest private question", p_mode: "single", p_results_public: false, p_options: ["Yes", "No"], p_request_id: randomUUID() });
  await rpc("launch_survey", { p_room_id: room.roomId, p_survey_id: latest.id });
  const [actor] = await rpc("join_room", { p_room_id: room.roomId, p_token_hash: randomUUID().replaceAll("-", "").repeat(2) });
  await insert("questions", Array.from({ length: 8 }, (_, index) => ({ room_id: room.roomId, participant_id: actor.id, body: `Question ${index}`, status: "approved" })));
  await page.setViewportSize({ width: 1920, height: 1080 });
  await page.goto(`/r/${room.code}/projector`);
  const latestCard = survey(page, "Latest private question");
  await expect(latestCard).toContainText("Answer on your phone");
  await expect(latestCard.locator(".survey__bar")).toHaveCount(0);
  await expect(page.locator(".projector__q")).toHaveCount(5);
  const card = await box(latestCard), firstQuestion = await box(page.locator(".projector__q").first());
  expect(firstQuestion.y).toBeGreaterThanOrEqual(card.y + card.height);
  await rpc("close_survey", { p_room_id: room.roomId, p_survey_id: latest.id });
  await expect(page.locator(".survey")).toHaveCount(0, { timeout: 15_000 });
  await expect(page.locator(".projector__q")).toHaveCount(8);
  await page.goto(`/r/${room.code}`);
  await expect(page.locator(".survey")).toHaveCount(0);
  await expect(page.getByLabel("Ask a question")).toBeEnabled();
});

test("a stale answer receives the closed-survey refusal", async ({ page }) => {
  const room = await fixture(); await page.goto(`/r/${room.code}`); await choose(page, "Design");
  await page.route(`**/r/${room.code}/participate`, async route => {
    await rpc("close_survey", { p_room_id: room.roomId, p_survey_id: room.surveyId });
    await route.continue();
  });
  const sent = answered(page); await survey(page, room.question).getByRole("button", { name: "Answer", exact: true }).click();
  expect((await sent).status()).toBe(400);
  await expect(page.getByText("This survey has closed.", { exact: true })).toBeVisible();
});

test("a second answer from another tab's identity receives the immutable-answer refusal", async ({ page }) => {
  const room = await fixture(); await page.goto(`/r/${room.code}`); await choose(page, "Delivery");
  await page.route(`**/r/${room.code}/participate`, async route => {
    // Commit the first answer with this browser's real returned cookie while
    // the visible tab still has the pre-answer state, as a second tab can do.
    const first = await page.request.post(`/r/${room.code}/participate`, { headers: { Origin: BASE_URL }, data: { action: "answer", surveyId: room.surveyId, optionIds: [room.options[0].id] } });
    expect(first.status()).toBe(200);
    const body = await first.json();
    expect(Object.keys(body).sort()).toEqual(["ok", "survey"]);
    expect(body).toMatchObject({ ok: true, survey: { id: room.surveyId, mine: [room.options[0].id], disclosure: { state: "private" } } });
    await route.continue();
  });
  const sent = answered(page); await survey(page, room.question).getByRole("button", { name: "Answer", exact: true }).click();
  expect((await sent).status()).toBe(400);
  await expect(page.getByText("You already answered this one.", { exact: true })).toBeVisible();
  await page.unroute(`**/r/${room.code}/participate`);
  await page.reload();
  await expect(choice(page, "Design")).toContainText("Your choice");
});

test("survey text is rendered as text and answering requires the essential cookie", async ({ page, request }) => {
  const room = await fixture({ question: "<script>alert('survey-xss')</script>", options: ["<img src=x onerror=alert(1)>", "Other"] });
  const denied = await request.post(`/r/${room.code}/participate`, { headers: { Origin: BASE_URL }, data: { action: "answer", surveyId: room.surveyId, optionIds: [room.options[0].id] } });
  expect(denied.status()).toBe(400); expect((await denied.json()).error).toContain("cookies");
  expect(await select("participants", `room_id=eq.${room.roomId}&select=id`)).toEqual([]);
  await page.goto(`/r/${room.code}`);
  const card = survey(page, room.question);
  await expect(card).toContainText("<script>alert('survey-xss')</script>");
  await expect(card).toContainText("<img src=x onerror=alert(1)>");
  await expect(card.locator("script, img")).toHaveCount(0);
});
