import { setupClerkTestingToken } from "@clerk/testing/playwright";
import { BASE_URL } from "../e2e/support/server";
import { expectTheme } from "../e2e/support/theme";
import { randomUUID } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import { openOrganizationProfile, readAuthSeed, signInAsHost, type TestHost } from "../e2e/support/host";
import { insert, remove, rpc, select, update } from "../e2e/support/seeded";
import { answerSurveyExtremes } from "../e2e/support/survey-extremes";
import { expectSurveyResults } from "../e2e/support/survey-results";
import { expectStartsField } from "../e2e/support/date-time";
import { expectPricingGeometry, expectPricingReady } from "../e2e/support/pricing";
import { collapseRoomSettings, expandRoomSettings, openNewRoom } from "../e2e/support/host-disclosures";
import { createCloud, cloudResponses, expectCloudGeometry } from "../e2e/support/word-cloud";

/* Captures for inspection. Every file this writes is meant to be looked at.
 *
 * Readiness checks keep a spinner/error boundary from being filed as a screen.
 * F1 also reuses targeted field and result geometry/accessibility checks:
 * it came from a real phone, and the camera must catch the defects returning.
 * Passing assertions still do not approve the appearance of a PNG.
 *
 * Seeded through the server's own key, as the e2e fixtures are, and removed
 * afterwards — the workspace cascade takes its rooms, surveys and answers with
 * it. */

const SHOTS = "test-results/visual/shots";
const PHONE = { width: 390, height: 844 };
const DESKTOP = { width: 1280, height: 900 };
const PROJECTOR = { width: 1920, height: 1080 };

const seed = readAuthSeed();
const owned: string[] = [];
const rooms: string[] = [];

test.beforeAll(async () => { await mkdir(SHOTS, { recursive: true }); });
test.afterAll(async () => {
  for (const id of rooms.splice(0)) await remove("rooms", `id=eq.${id}`);
  for (const id of owned.splice(0)) await remove("workspaces", `id=eq.${id}`);
});

/** A room nobody owns, for the anonymous captures: they need no account, and
 *  they must not spend the test host's open-room allowance. */
async function publicRoom({ prepared = false, moderated = false } = {}) {
  const [workspace] = await insert("workspaces", { kind: "organization", clerk_org_id: "org_visual_" + randomUUID() });
  owned.push(String(workspace.id));
  const code = "V" + randomUUID().replaceAll("-", "").slice(0, 5).toUpperCase();
  const [room] = prepared
    ? await rpc("prepare_room", { p_workspace_id: workspace.id, p_code: code, p_name: "Product review — Q&A",
        p_moderated: moderated, p_request_id: randomUUID(), p_prepared_limit: 20,
        p_starts_at: new Date(Date.now() + 86_400_000).toISOString(), p_starts_tz: "Europe/Warsaw" })
    : await rpc("open_room", { p_workspace_id: workspace.id, p_code: code, p_name: "Product review — Q&A",
        p_moderated: moderated, p_request_id: randomUUID(), p_participant_cap: 100, p_open_limit: 10 });
  return { id: String(room.id), code };
}

/** The room the signed-in host owns, so the member captures show the console a
 *  real administrator sees rather than a fixture's. */
async function memberRoom(host: TestHost, { prepared = false } = {}) {
  if (!host.orgId) throw new Error("The visual captures need the host's test organization.");
  let [workspace] = await select("workspaces", "clerk_org_id=eq." + host.orgId + "&select=id");
  if (!workspace) {
    [workspace] = await insert("workspaces", { kind: "organization", clerk_org_id: host.orgId });
    owned.push(String(workspace.id));
  }
  const code = "W" + randomUUID().replaceAll("-", "").slice(0, 5).toUpperCase();
  const [room] = await rpc(prepared ? "prepare_room" : "open_room", prepared
    ? { p_workspace_id: workspace.id, p_code: code, p_name: "Roadmap AMA", p_moderated: true, p_request_id: randomUUID(),
        p_prepared_limit: 20, p_starts_at: new Date(Date.now() + 172_800_000).toISOString(), p_starts_tz: "Europe/Warsaw" }
    : { p_workspace_id: workspace.id, p_code: code, p_name: "Roadmap AMA", p_moderated: true, p_request_id: randomUUID(),
        p_participant_cap: 100, p_open_limit: 99 });
  rooms.push(String(room.id));
  return { id: String(room.id), code };
}

async function survey(roomId: string, options: {
  question: string; choices: string[]; mode?: "single" | "multiple"; resultsPublic?: boolean; launch?: boolean;
  kind?: "choice" | "rating"; scores?: number[]; correctPosition?: number; lowLabel?: string; highLabel?: string;
}) {
  const [created] = await rpc("create_survey", {
    p_room_id: roomId, p_question: options.question, p_mode: options.mode ?? "single",
    p_results_public: options.resultsPublic ?? false, p_options: options.choices, p_request_id: randomUUID(),
    p_kind: options.kind ?? "choice", p_scores: options.scores, p_correct_position: options.correctPosition,
    p_rating_min_label: options.lowLabel, p_rating_max_label: options.highLabel,
  });
  const rows = await select("survey_options", "survey_id=eq." + created.id + "&select=id,label&order=position");
  if (options.launch !== false) await rpc("launch_survey", { p_room_id: roomId, p_survey_id: created.id });
  return { id: String(created.id), choices: rows.map(row => ({ id: String(row.id), label: String(row.label) })) };
}

/** Answers from other phones, so a capture named "results" has results in it. */
async function crowd(roomId: string, surveyId: string, picks: string[][]) {
  for (const optionIds of picks) {
    // A token hash is a sha256 in every other fixture; two joined UUIDs are the
    // same 64 characters and need no hashing of a secret that does not exist.
    const [participant] = await rpc("join_room", { p_room_id: roomId, p_token_hash: randomUUID().replaceAll("-", "").repeat(2) });
    await rpc("answer_survey", { p_survey_id: surveyId, p_participant_id: participant.id, p_option_ids: optionIds });
  }
}

async function shoot(page: Page, name: string, viewport: { width: number; height: number }, ready?: () => Promise<void>) {
  await page.setViewportSize(viewport);
  // Let the layout settle at the new width before the shutter.
  await page.waitForTimeout(250);
  await page.evaluate(() => document.fonts.ready);
  await ready?.();
  await page.screenshot({ path: SHOTS + "/" + name + ".png", fullPage: true });
}

/** No sideways scroll at 390 is the one checklist item worth failing on: a
 *  full-page screenshot cannot show it, which is how it ships. */
async function noSidewaysScroll(page: Page) {
  expect(await page.evaluate(() => ({
    client: document.documentElement.clientWidth, scroll: document.documentElement.scrollWidth,
  }))).toEqual({ client: 390, scroll: 390 });
}

function surveyCard(page: Page, question: string) {
  return page.getByRole("article", { name: question, exact: true });
}

test("host comment: one word and the 1000-character limit on console, Live phone and wall", async ({ page, browser }) => {
  test.setTimeout(360_000);
  await signInAsHost(page, seed.hostA.email);
  const room = await memberRoom(seed.hostA);
  const [participant] = await rpc("join_room", { p_room_id: room.id,
    p_token_hash: randomUUID().replaceAll("-", "").repeat(2) });
  const [question] = await rpc("ask_question", { p_room_id: room.id, p_participant_id: participant.id,
    p_body: "What should the team do after this session?", p_request_id: randomUUID() });
  const phoneContext = await browser.newContext({ baseURL: BASE_URL, viewport: PHONE, colorScheme: "dark" });
  const wallContext = await browser.newContext({ baseURL: BASE_URL, viewport: PROJECTOR, colorScheme: "dark" });
  try {
    const phone = await phoneContext.newPage();
    const wall = await wallContext.newPage();
    const long = ("Write the decision down, name its owner, and agree the next check-in.\n" +
      "Keep the comment useful after the room closes, including enough context for someone who was not there. ").repeat(12).slice(0, 1000);
    expect(long).toHaveLength(1000);
    for (const [state, comment] of [["one-word", "Document."], ["limit", long]] as const) {
      await rpc("save_question_answer", { p_room_id: room.id, p_question_id: question.id, p_answer: comment });
      for (const palette of ["dark", "light"] as const) {
        for (const surface of [page, phone, wall]) {
          await surface.context().addCookies([{ name: "askone-theme", value: palette, url: BASE_URL }]);
          await surface.emulateMedia({ colorScheme: palette });
        }
        await page.goto(`/rooms/${room.code}`);
        await expect(page.getByText(comment, { exact: true })).toBeVisible();
        await shoot(page, `question-comment-${state}-console-${palette}`, DESKTOP);
        await phone.goto(`/r/${room.code}`);
        await expect(phone.getByText(comment, { exact: true })).toBeVisible();
        await shoot(phone, `question-comment-${state}-phone-${palette}`, PHONE, () => noSidewaysScroll(phone));
        await wall.goto(`/r/${room.code}/projector`);
        await expect(wall.getByText(comment, { exact: true })).toBeVisible();
        await shoot(wall, `question-comment-${state}-wall-${palette}`, PROJECTOR, async () => {
          expect(await wall.evaluate(() => document.documentElement.scrollHeight)).toBeLessThanOrEqual(PROJECTOR.height);
        });
      }
    }
    await rpc("close_room", { p_room_id: room.id, p_recipient_hash: randomUUID().replaceAll("-", "").repeat(2) });
    for (const palette of ["dark", "light"] as const) {
      await page.context().addCookies([{ name: "askone-theme", value: palette, url: BASE_URL }]);
      await page.emulateMedia({ colorScheme: palette });
      await page.goto(`/rooms/${room.code}`);
      await expect(page.getByRole("heading", { name: "Report", exact: true })).toBeVisible();
      await expect(page.getByText(long, { exact: true })).toBeVisible();
      await shoot(page, `question-comment-limit-report-${palette}`, DESKTOP);
    }
  } finally { await phoneContext.close(); await wallContext.close(); }
});

for (const density of ["long", "fifty"] as const) test(`J1b cloud ${density}: console, audience, wall and Report`, async ({ page, browser }) => {
  test.setTimeout(360_000);
  await signInAsHost(page, seed.hostA.email);
  const room = await memberRoom(seed.hostA);
  const question = "One word you are taking away?";
  const surveyId = await createCloud(room.id, question);
  const words = density === "long" ? ["W".repeat(40)] : Array.from({ length: 50 }, (_, i) => `Distinct ${i + 1}`);
  await cloudResponses(room.id, surveyId, words);
  const context = await browser.newContext({ baseURL: BASE_URL });
  try {
    const publicPage = await context.newPage();
    async function captureCloud(surface: Page, name: string, path: string) {
      for (const palette of ["dark", "light"] as const) {
        await surface.context().addCookies([{ name: "askone-theme", value: palette, url: BASE_URL }]);
        await surface.emulateMedia({ colorScheme: palette });
        await surface.goto(path);
        for (const viewport of [PHONE, DESKTOP, PROJECTOR, { width: 3840, height: 2160 }]) {
          await shoot(surface, `j1b-${density}-${name}-${palette}-${viewport.width}`, viewport, async () => {
            await expectCloudGeometry(surface, words.length);
            await expect(surveyCard(surface, question).locator(".survey__word--base")).toHaveCount(words.length);
          });
        }
      }
    }
    await captureCloud(page, "console-live", `/rooms/${room.code}`);
    await captureCloud(publicPage, "audience-live", `/r/${room.code}`);
    await captureCloud(publicPage, "wall-live", `/r/${room.code}/projector`);
    await rpc("close_room", { p_room_id: room.id, p_recipient_hash: randomUUID().replaceAll("-", "").repeat(2) });
    await captureCloud(page, "report", `/rooms/${room.code}`);
    await expect(page.getByRole("heading", { name: "Report", exact: true })).toBeVisible();
    await captureCloud(publicPage, "audience-closed", `/r/${room.code}`);
    await captureCloud(publicPage, "wall-closed", `/r/${room.code}/projector`);
  } finally { await context.close(); }
});

test("J1b live private cloud: answerable phone and prompt-only wall in both palettes", async ({ browser }) => {
  const room = await publicRoom();
  const question = "What should we carry into the next session?";
  const surveyId = await createCloud(room.id, question, false);
  await cloudResponses(room.id, surveyId, ["This word must stay hidden"]);
  const context = await browser.newContext({ baseURL: BASE_URL });
  try {
    const audience = await context.newPage();
    const wall = await context.newPage();
    for (const palette of ["dark", "light"] as const) {
      await context.addCookies([{ name: "askone-theme", value: palette, url: BASE_URL }]);
      await audience.emulateMedia({ colorScheme: palette });
      await wall.emulateMedia({ colorScheme: palette });
      await audience.goto(`/r/${room.code}`);
      const audienceCard = surveyCard(audience, question);
      await expect(audienceCard).toBeVisible();
      await expect(audience.getByLabel("Your response", { exact: true })).toBeVisible();
      await expect(audienceCard.locator(".survey__cloud, .survey__summary, .survey__word")).toHaveCount(0);
      await expect(audience.getByText("This word must stay hidden", { exact: true })).toHaveCount(0);
      await shoot(audience, `j1b-private-live-audience-${palette}`, PHONE);

      await wall.goto(`/r/${room.code}/projector`);
      const wallCard = surveyCard(wall, question);
      await expect(wallCard).toBeVisible();
      await expect(wall.getByText("Add your response on your phone.", { exact: true })).toBeVisible();
      await expect(wallCard.locator(".survey__cloud, .survey__summary, .survey__word")).toHaveCount(0);
      await expect(wall.getByText("This word must stay hidden", { exact: true })).toHaveCount(0);
      await shoot(wall, `j1b-private-live-wall-${palette}`, PROJECTOR);
    }
  } finally { await context.close(); }
});

for (const variant of ["rating-five", "rating-ten", "quiz-public", "quiz-private"] as const) {
  test(`J1a ${variant}: console, phone, wall and Report across disclosure states`, async ({ page, browser }) => {
    test.setTimeout(360_000);
    await signInAsHost(page, seed.hostA.email);
    const room = await memberRoom(seed.hostA);
    const rating = variant.startsWith("rating"), range = variant === "rating-ten" ? 10 : 5;
    const resultsPublic = variant !== "quiz-private";
    const numbers = Array.from({ length: range }, (_, index) => index + 1);
    const question = rating ? "How useful was this session?" : "Which planet is closest to the Sun?";
    const current = await survey(room.id, { question,
      kind: rating ? "rating" : "choice", choices: rating ? numbers.map(String) : ["Mercury", "Venus", "Earth", "Mars"],
      scores: rating ? numbers : undefined, correctPosition: rating ? undefined : 1,
      lowLabel: rating ? "Not useful" : undefined, highLabel: rating ? "Very useful" : undefined, resultsPublic, launch: false });
    const phoneContext = await browser.newContext({ baseURL: BASE_URL, viewport: PHONE, colorScheme: "dark" });
    const wallContext = await browser.newContext({ baseURL: BASE_URL, viewport: PROJECTOR, colorScheme: "dark" });
    try {
      const phone = await phoneContext.newPage(), wall = await wallContext.newPage();
      async function capture(surface: Page, name: string, path: string, counts: boolean, key: boolean, absent = false) {
        for (const palette of ["dark", "light"] as const) {
          await surface.context().addCookies([{ name: "askone-theme", value: palette, url: BASE_URL }]);
          await surface.emulateMedia({ colorScheme: palette });
          await surface.goto(path);
          const card = surveyCard(surface, question);
          if (absent) await expect(card).toHaveCount(0);
          else await expect(card).toBeVisible();
          if (key) await expect(surface.getByText("Correct answer", { exact: true })).toBeVisible();
          else await expect(surface.getByText("Correct answer", { exact: true })).toHaveCount(0);
          if (counts) await expect(card.locator(".survey__result").first()).toBeVisible();
          else await expect(card.locator(".survey__result, .survey__summary")).toHaveCount(0);
          for (const viewport of [PHONE, DESKTOP, PROJECTOR]) {
            await shoot(surface, `j1a-${variant}-${name}-${palette}-${viewport.width}`, viewport, async () => {
              if (counts) await expectSurveyResults(surface);
              expect(await surface.evaluate(() => document.documentElement.scrollWidth)).toBe(viewport.width);
            });
          }
        }
      }
      await capture(page, "draft", `/rooms/${room.code}`, false, !rating);
      await rpc("launch_survey", { p_room_id: room.id, p_survey_id: current.id });
      await crowd(room.id, current.id, [[current.choices[0].id], [current.choices.at(-1)!.id]]);
      await capture(page, "console-live", `/rooms/${room.code}`, true, !rating);
      await capture(phone, "phone-live-unanswered", `/r/${room.code}`, false, false);
      await capture(wall, "wall-live", `/r/${room.code}/projector`, false, false);
      await surveyCard(phone, question).locator(".survey__choice").last().click();
      const saved = phone.waitForResponse(response => response.request().method() === "POST"
        && new URL(response.url()).pathname.endsWith("/participate") && response.request().postDataJSON()?.action === "answer");
      await surveyCard(phone, question).getByRole("button", { name: "Answer", exact: true }).click();
      expect((await saved).status()).toBe(200);
      await expect(phone.getByText("Your choice", { exact: true })).toBeVisible();
      await capture(phone, "phone-live-answered", `/r/${room.code}`, resultsPublic, false);
      await rpc("close_survey", { p_room_id: room.id, p_survey_id: current.id });
      await capture(phone, "phone-closed", `/r/${room.code}`, resultsPublic, !rating && resultsPublic, !resultsPublic);
      await capture(wall, "wall-closed", `/r/${room.code}/projector`, resultsPublic, !rating && resultsPublic, !resultsPublic);
      await rpc("close_room", { p_room_id: room.id, p_recipient_hash: randomUUID().replaceAll("-", "").repeat(2) });
      await capture(page, "report", `/rooms/${room.code}`, true, !rating);
      await expect(page.getByRole("heading", { name: "Report", exact: true })).toBeVisible();
    } finally { await phoneContext.close(); await wallContext.close(); }
  });
}

test("the audience, on a phone, through a survey's whole life", async ({ page }) => {
  const room = await publicRoom();
  const question = "Which topic should we cover next?";
  const live = await survey(room.id, { question, choices: ["Discovery", "Delivery", "Pricing"] });

  await page.setViewportSize(PHONE);
  await page.goto("/r/" + room.code);
  const card = surveyCard(page, question);
  await expect(card).toBeVisible();
  await noSidewaysScroll(page);
  await shoot(page, "audience-01-private-live", PHONE);

  await card.locator(".survey__option").filter({ hasText: "Delivery" }).locator(".check").click();
  const answered = page.waitForResponse(response => response.request().method() === "POST"
    && response.url().endsWith(`/r/${room.code}/participate`));
  await card.getByRole("button", { name: "Answer", exact: true }).click();
  await answered;
  await expect(page.getByText("Your choice")).toBeVisible();
  await shoot(page, "audience-02-private-answered", PHONE);

  // Revealed while the room watches: the same survey, now with totals.
  await crowd(room.id, live.id, [[live.choices[0].id], [live.choices[1].id], [live.choices[1].id]]);
  await rpc("set_survey_results_public", { p_room_id: room.id, p_survey_id: live.id, p_public: true });
  await page.reload();
  await expect(card.locator(".survey__count").first()).toBeVisible();
  await noSidewaysScroll(page);
  await shoot(page, "audience-03-public-revealed", PHONE, () => expectSurveyResults(page));

  await rpc("close_survey", { p_room_id: room.id, p_survey_id: live.id });
  await page.reload();
  await expect(card).toBeVisible();
  await shoot(page, "audience-04-public-closed", PHONE, () => expectSurveyResults(page));

  // A private survey that closes without a reveal leaves no card behind. This
  // captures the room *without* it — the state the code deliberately makes
  // unreachable, photographed so a regression is visible rather than argued.
  await rpc("set_survey_results_public", { p_room_id: room.id, p_survey_id: live.id, p_public: false });
  await page.reload();
  await expect(page.locator(".survey")).toHaveCount(0);
  await shoot(page, "audience-05-private-closed-is-absent", PHONE);
});

test("a room that has not opened, and the projector behind the speaker", async ({ page }) => {
  const waiting = await publicRoom({ prepared: true });
  await page.setViewportSize(PHONE);
  await page.goto("/r/" + waiting.code);
  await noSidewaysScroll(page);
  await shoot(page, "audience-06-prepared", PHONE);
  await page.goto("/r/" + waiting.code + "/projector");
  await shoot(page, "projector-01-prepared", PROJECTOR);

  const room = await publicRoom();
  const question = "How are you finding the pace?";
  const live = await survey(room.id, { question, choices: ["Too slow", "About right", "Too fast"] });
  await page.goto("/r/" + room.code + "/projector");
  const projectorSurvey = surveyCard(page, question);
  await expect(projectorSurvey).toBeVisible();
  await shoot(page, "projector-02-survey-private", PROJECTOR);

  await crowd(room.id, live.id, [[live.choices[1].id], [live.choices[1].id], [live.choices[2].id]]);
  await rpc("set_survey_results_public", { p_room_id: room.id, p_survey_id: live.id, p_public: true });
  await page.reload();
  // A projector has no answered visitor identity. The reveal setting leaves
  // live choices visible, but totals cannot influence people still answering.
  await expect(projectorSurvey).toBeVisible();
  await expect(projectorSurvey.locator(".survey__count, .survey__summary, .survey__bar")).toHaveCount(0);
  await shoot(page, "projector-03-survey-revealed", PROJECTOR);

  // Keep this existing phone capture on the same revealed live survey.
  await page.setViewportSize(PHONE);
  await expect(projectorSurvey.locator(".survey__question")).toHaveText("How are you finding the pace?");
  await expect(projectorSurvey.locator(".survey__label")).toHaveText(["Too slow", "About right", "Too fast"]);
  await expect(projectorSurvey.locator(".survey__count, .survey__summary, .survey__bar")).toHaveCount(0);
  await noSidewaysScroll(page);
  await shoot(page, "projector-04-survey-revealed-phone", PHONE);
});

test("the host's own screens, at a desk and on a phone", async ({ page }) => {
  await signInAsHost(page, seed.hostA.email);

  await page.goto("/rooms");
  await expect(page.getByRole("form", { name: "New room", exact: true })).toBeHidden();
  await shoot(page, "host-01-dashboard-desktop", DESKTOP);
  await page.setViewportSize(PHONE);
  await noSidewaysScroll(page);
  await shoot(page, "host-02-dashboard-phone", PHONE);
  const newRoom = await openNewRoom(page);
  await expectStartsField(newRoom, /Adding a start time makes Save as upcoming the default/);
  await shoot(page, "h1-new-room-open-phone", PHONE);
  await shoot(page, "h1-new-room-open-desktop", DESKTOP);
  await newRoom.getByLabel("Starts (optional)", { exact: true }).fill("2027-03-25T15:30");
  await expect(newRoom.locator('button[type="submit"]').first()).toHaveText("Save as upcoming");
  await expectStartsField(newRoom, /Adding a start time makes Save as upcoming the default/);
  await shoot(page, "host-02b-dashboard-starts-filled-phone", PHONE);
  // The native editor has a focus/edit state of its own; reaching it must not
  // depend on opening the Calendar button's picker.
  await newRoom.getByLabel("Starts (optional)", { exact: true }).focus();
  await shoot(page, "host-02c-dashboard-starts-focused-phone", PHONE);
  await newRoom.getByLabel("Starts (optional)", { exact: true }).fill("");
  await expect(newRoom.locator('button[type="submit"]').first()).toHaveText("Open now");

  const prepared = await memberRoom(seed.hostA, { prepared: true });
  await page.goto("/rooms/" + prepared.code);
  await expect(page.getByText("Upcoming", { exact: true })).toBeVisible();
  await expect(page.getByRole("form", { name: "Upcoming room details", exact: true })).toBeHidden();
  await shoot(page, "host-03-prepared-console", DESKTOP);
  await shoot(page, "host-03b-prepared-console-phone", PHONE);
  await expandRoomSettings(page);
  const preparedDetails = page.getByRole("form", { name: "Upcoming room details", exact: true });
  await expectStartsField(preparedDetails, /This time is a label; the room opens when you choose Open now/);
  // K2: a three-valued chooser, so the control to photograph is the group.
  await expect(page.getByRole("group", { name: "Moderation mode", exact: true })).toBeVisible();
  await shoot(page, "h1-upcoming-settings-expanded-phone", PHONE);
  await preparedDetails.getByLabel("Starts (optional)", { exact: true }).focus();
  await shoot(page, "host-03c-prepared-starts-focused-phone", PHONE);
  await preparedDetails.getByLabel("Starts (optional)", { exact: true }).fill("");
  await expectStartsField(preparedDetails, /This time is a label; the room opens when you choose Open now/);
  await shoot(page, "host-03d-prepared-starts-cleared-phone", PHONE);

  const room = await memberRoom(seed.hostA);
  // Revealed, because design stage D qualified this control and the console had
  // only ever been photographed with the tick unticked: revealed, a live survey's
  // totals reach the participants who have answered and nobody else, and the
  // projector shows them on close. The sentence that says so is asserted below
  // and had no capture until now (`2026-09-17`, reading the stage D sweep).
  const live = await survey(room.id, { question: "Which topic should we cover next?", choices: ["Discovery", "Delivery", "Pricing"], resultsPublic: true });
  await survey(room.id, { question: "A survey still being written", choices: ["One", "Two"], launch: false });
  await crowd(room.id, live.id, [[live.choices[0].id], [live.choices[2].id], [live.choices[2].id]]);

  await page.goto("/rooms/" + room.code);
  await expect(page.getByRole("heading", { name: "Surveys", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Edit room name", exact: true })).toBeHidden();
  await expect(page.getByRole("group", { name: "Moderation mode", exact: true })).toBeHidden();
  await expect(page.getByText("Only participants who have answered see them.")).toBeVisible();
  await shoot(page, "host-04-open-console-desktop", DESKTOP);
  await page.setViewportSize(PHONE);
  await noSidewaysScroll(page);
  await shoot(page, "host-05-open-console-phone", PHONE);
});

test("H1 disclosures, exports and the final question page in both palettes", async ({ page, context }) => {
  await signInAsHost(page, seed.hostA.email);
  const room = await memberRoom(seed.hostA);
  const [person] = await rpc("join_room", { p_room_id: room.id, p_token_hash: randomUUID().replaceAll("-", "").repeat(2) });
  await insert("questions", Array.from({ length: 51 }, (_, index) => ({
    room_id: room.id, participant_id: person.id, body: `A workshop question ${index + 1}`, status: "approved",
  })));
  for (const palette of ["dark", "light"] as const) {
    await context.addCookies([{ name: "askone-theme", value: palette, url: BASE_URL }]);
    await page.emulateMedia({ colorScheme: palette });
    for (const viewport of [PHONE, DESKTOP, PROJECTOR]) {
      await page.setViewportSize(viewport);
      await page.goto("/rooms");
      await expect(page.getByRole("form", { name: "New room", exact: true })).toBeHidden();
      await shoot(page, `h1-dashboard-${palette}-${viewport.width}`, viewport);
      const form = await openNewRoom(page);
      await shoot(page, `h1-new-room-expanded-${palette}-${viewport.width}`, viewport);
      await form.getByRole("button", { name: "Cancel", exact: true }).click();
      await expect(page.getByRole("button", { name: "New room", exact: true })).toBeFocused();

      await page.goto(`/rooms/${room.code}`);
      await expect(page.locator(".feed-end")).toHaveCount(0);
      const exportButton = page.getByRole("button", { name: "Export", exact: true });
      await exportButton.click();
      await expect(page.getByRole("link", { name: "Export Q&A", exact: true })).toBeVisible();
      await expect(page.getByRole("link", { name: "Export surveys", exact: true })).toBeVisible();
      await shoot(page, `h1-export-open-${palette}-${viewport.width}`, viewport);
      await page.keyboard.press("Escape");
      await expandRoomSettings(page);
      await expect(page.getByRole("button", { name: "Edit room name", exact: true })).toBeVisible();
      await shoot(page, `h1-settings-expanded-${palette}-${viewport.width}`, viewport);
      await collapseRoomSettings(page);
      await page.getByRole("link", { name: "Next questions", exact: true }).click();
      await expect(page.locator(".qrow")).toHaveCount(1);
      await expect(page.locator(".feed-end")).toBeVisible();
      await expect(page.getByRole("link", { name: "Next questions", exact: true })).toHaveCount(0);
      await shoot(page, `h1-final-question-page-${palette}-${viewport.width}`, viewport);
      if (viewport.width === PHONE.width) await noSidewaysScroll(page);
    }
  }
});

test("E2 floating row actions and native confirmations in both palettes", async ({ page, context }) => {
  await signInAsHost(page, seed.hostA.email);
  const room = await memberRoom(seed.hostA);
  const [person] = await rpc("join_room", { p_room_id: room.id, p_token_hash: randomUUID().replaceAll("-", "").repeat(2) });
  await rpc("ask_question", { p_room_id: room.id, p_participant_id: person.id, p_body: "A question waiting for the moderator", p_request_id: randomUUID() });
  for (const palette of ["dark", "light"] as const) {
    await context.addCookies([{ name: "askone-theme", value: palette, url: BASE_URL }]);
    await page.emulateMedia({ colorScheme: palette });
    for (const viewport of [{ width: 320, height: 844 }, DESKTOP]) {
      await page.setViewportSize(viewport);
      await page.goto("/rooms");
      const row = page.locator(`.table__row:has(.table__link[href="/rooms/${room.code}"])`);
      const trigger = row.getByRole("button", { name: "More actions", exact: true });
      await trigger.click();
      await expect(row.getByRole("group", { name: "More actions", exact: true })).toBeVisible();
      await page.screenshot({ path: `${SHOTS}/e2-dashboard-menu-${palette}-${viewport.width}.png`, fullPage: true });
      await row.getByRole("button", { name: "Close room", exact: true }).click();
      const close = page.getByRole("dialog", { name: "Close room", exact: true });
      await expect(close).toBeVisible();
      await page.screenshot({ path: `${SHOTS}/e2-dashboard-close-${palette}-${viewport.width}.png`, fullPage: true });
      await close.getByRole("button", { name: "Cancel", exact: true }).click();
      await page.goto(`/rooms/${room.code}`);
      await expandRoomSettings(page);
      await page.getByRole("group", { name: "Moderation mode", exact: true }).getByRole("button", { name: "No moderation", exact: true }).click();
      const moderation = page.getByRole("dialog", { name: "Confirm moderation change", exact: true });
      await expect(moderation).toContainText("1 waiting question");
      await expect(moderation.getByRole("button", { name: "Use no moderation", exact: true })).toBeEnabled();
      await page.screenshot({ path: `${SHOTS}/e2-moderation-dialog-${palette}-${viewport.width}.png`, fullPage: true });
      await moderation.getByRole("button", { name: "Cancel", exact: true }).click();
      const question = page.locator(".qrow").first();
      await question.getByRole("button", { name: "More actions", exact: true }).click();
      await expect(question.getByRole("button", { name: "Ban participant", exact: true })).toBeVisible();
      await page.screenshot({ path: `${SHOTS}/e2-question-menu-${palette}-${viewport.width}.png`, fullPage: true });
      await question.getByRole("button", { name: "Ban participant", exact: true }).click();
      const ban = page.getByRole("dialog", { name: "Confirm the ban", exact: true });
      await expect(ban).toBeVisible();
      await page.screenshot({ path: `${SHOTS}/e2-ban-dialog-${palette}-${viewport.width}.png`, fullPage: true });
      await ban.getByRole("button", { name: "Cancel", exact: true }).click();
    }
  }
});

test("F1 aligned external survey counts and E1 split panes in both palettes", async ({ page, context }) => {
  test.setTimeout(240_000);
  await signInAsHost(page, seed.hostA.email);
  const room = await memberRoom(seed.hostA);
  await update("rooms", `id=eq.${room.id}`, { description:
    "Room notes with enough detail to use the whole panel. ".repeat(36) });
  const question = "Which ideas should we carry into the next workshop?";
  const live = await survey(room.id, { question,
    choices: ["One respondent", "Every respondent", "No respondents"], mode: "multiple", resultsPublic: true });
  await answerSurveyExtremes(room.id, live.id, live.choices.map(choice => choice.id));
  for (const state of ["open", "closed"] as const) {
    // Use the existing fixture transaction, not the UI close action that can
    // send a recap. Closing also makes these results visible on the wall.
    if (state === "closed") await rpc("close_room", { p_room_id: room.id,
      p_recipient_hash: randomUUID().replaceAll("-", "").repeat(2) });
    for (const palette of ["dark", "light"] as const) {
      await context.addCookies([{ name: "askone-theme", value: palette, url: BASE_URL }]);
      await page.goto(`/rooms/${room.code}`);
      await expect(page.getByRole("button", { name: "Edit room name", exact: true })).toBeHidden();
      await expect(surveyCard(page, question).locator(".survey__count")).toHaveCount(3);
      await expectTheme(page, palette);
      for (const width of [390, 720, 721, 1280, 3840]) {
        await shoot(page, `f1-${state}-${palette}-w${width}`, { width, height: 900 }, () => expectSurveyResults(page));
      }
      // E3: capture the new inline state too; resting captures above keep the pencil.
      await expandRoomSettings(page);
      await page.getByRole("button", { name: "Edit room name", exact: true }).click();
      const nameEditor = page.getByRole("form", { name: "Edit room name", exact: true });
      await expect(nameEditor.getByRole("textbox", { name: "Room name", exact: true })).toBeVisible();
      for (const width of [390, 1280, 3840]) {
        await shoot(page, `e3-name-editor-${state}-${palette}-w${width}`, { width, height: 900 });
      }
      await nameEditor.getByRole("button", { name: "Cancel", exact: true }).click();
      await page.getByRole("button", { name: "Edit description", exact: true }).click();
      const descriptionEditor = page.getByRole("form", { name: "Edit room description", exact: true });
      await expect(descriptionEditor.getByRole("textbox", { name: "Room description", exact: true })).toBeVisible();
      for (const width of [390, 1280]) {
        await shoot(page, `e3-description-editor-${state}-${palette}-w${width}`, { width, height: 900 });
      }
      await descriptionEditor.getByRole("button", { name: "Cancel", exact: true }).click();
      await collapseRoomSettings(page);
      await page.getByRole("navigation", { name: "Question view", exact: true })
        .getByRole("link", { name: "Audience view", exact: true }).click();
      await expect(page.getByRole("link", { name: "Audience view", exact: true })).toHaveAttribute("aria-current", "page");
      await shoot(page, `e1-${state}-${palette}-audience-segment`, PHONE);
      if (state === "open") {
        await page.getByRole("button", { name: "New survey", exact: true }).click();
        const editor = page.getByRole("form", { name: "New survey", exact: true });
        for (const mode of ["Single choice", "Multiple choice"]) {
          await editor.getByRole("button", { name: mode, exact: true }).click();
          await shoot(page, `e1-${palette}-${mode === "Single choice" ? "single" : "multiple"}-segment`, PHONE);
        }
        await editor.getByRole("button", { name: "Cancel", exact: true }).click();
      } else {
        await page.goto(`/r/${room.code}`);
        await expect(surveyCard(page, question).locator(".survey__count")).toHaveCount(3);
        await shoot(page, `f1-results-audience-${palette}`, PHONE, () => expectSurveyResults(page));
        await page.goto(`/r/${room.code}/projector`);
        await expect(surveyCard(page, question).locator(".survey__count")).toHaveCount(3);
        // F1 follow-up restores the compact preview, with both exact counts
        // and percentages. Capture both sides of its typography breakpoint.
        for (const width of [390, 720, 721]) {
          await shoot(page, `f1-results-projector-${palette}-w${width}`, { width, height: 900 }, () => expectSurveyResults(page));
        }
        await shoot(page, `f1-results-projector-${palette}-wall`, PROJECTOR, () => expectSurveyResults(page));
      }
    }
  }
});

// Explicit light captures complement the config's fixed dark baseline. These
// PNGs require human inspection; generating them is not a visual approval.
test("light audience and privacy at 390", async ({ page, context }) => {
  await context.addCookies([{ name: "askone-theme", value: "light", url: BASE_URL }]);
  const room = await publicRoom();
  const question = "Which topic should we cover next?";
  await survey(room.id, { question, choices: ["Discovery", "Delivery", "Pricing"], resultsPublic: true });
  await page.setViewportSize(PHONE);
  await page.goto("/r/" + room.code);
  const card = surveyCard(page, question);
  await expect(card).toBeVisible();
  await expect(card.locator(".survey__count, .survey__summary, .survey__bar")).toHaveCount(0);
  await expectTheme(page, "light");
  await noSidewaysScroll(page);
  await shoot(page, "light-audience-survey-phone", PHONE);
  await page.goto("/privacy");
  await expectTheme(page, "light");
  await noSidewaysScroll(page);
  await shoot(page, "light-privacy-phone", PHONE);
});

test("public landing and pricing include loaded organization plans in both palettes", async ({ page, context }) => {
  await setupClerkTestingToken({ page });
  for (const palette of ["light", "dark"] as const) {
    await context.addCookies([{ name: "askone-theme", value: palette, url: BASE_URL }]);
    await page.emulateMedia({ colorScheme: palette });
    for (const [path, name] of [["/", "landing"], ["/pricing", "pricing"]]) {
      await page.goto(path);
      await expectTheme(page, palette);
      await expectPricingReady(page);
      for (const [size, viewport] of [["phone", PHONE], ["desktop", DESKTOP], ["wide", PROJECTOR]] as const) {
        await shoot(page, `g1-${palette}-${name}-${size}`, viewport, () => expectPricingGeometry(page));
        // A separate section image keeps the new landing table readable in
        // the checklist without shrinking a long full-page capture to fit.
        await page.locator("#pricing").screenshot({
          path: `${SHOTS}/g1-${palette}-${name}-plans-${size}.png`, animations: "disabled",
        });
        if (name === "landing") {
          // The review restores the comparison's voice and shortens its survey
          // row. Capture that rhythm and the new hero at readable scale too.
          for (const [part, selector] of [["hero", ".lander__hero"], ["comparison", ".compare"]]) {
            await page.locator(selector).screenshot({
              path: `${SHOTS}/g1-${palette}-landing-${part}-${size}.png`, animations: "disabled",
            });
          }
        }
      }
    }
  }
});

test("Clerk sign-in and settings in both palettes, plus the light member Bar", async ({ page, context }) => {
  await setupClerkTestingToken({ page });
  for (const theme of ["light", "dark"] as const) {
    await context.addCookies([{ name: "askone-theme", value: theme, url: BASE_URL }]);
    await page.goto("/sign-in");
    await expect(page.getByLabel("Email address", { exact: true })).toBeVisible();
    await expectTheme(page, theme);
    await shoot(page, `${theme}-clerk-sign-in`, DESKTOP);
  }
  await signInAsHost(page, seed.hostA.email);
  for (const theme of ["light", "dark"] as const) {
    await context.addCookies([{ name: "askone-theme", value: theme, url: BASE_URL }]);
    await page.goto("/rooms");
    // The switcher owns both Clerk's pages and our permission-gated additions.
    await expectTheme(page, theme);
    await openOrganizationProfile(page, "Organization logo");
    await expect(page.locator(".cl-organizationProfile-root")).toBeVisible();
    await shoot(page, `e3-${theme}-organization-logo`, DESKTOP);
    await page.locator(".cl-organizationProfile-root").getByRole("button", { name: "API tokens", exact: true }).click();
    await shoot(page, `e3-${theme}-api-tokens-phone`, PHONE);
    await page.locator(".cl-organizationProfile-root").getByRole("button", { name: "Members", exact: true }).click();
    await shoot(page, `${theme}-clerk-settings`, DESKTOP);
    await page.keyboard.press("Escape");
  }
  await context.addCookies([{ name: "askone-theme", value: "light", url: BASE_URL }]);
  await page.goto("/rooms");
  await expectTheme(page, "light");
  await shoot(page, "light-host-dashboard-desktop", DESKTOP);
  await page.setViewportSize(PHONE);
  await noSidewaysScroll(page);
  await shoot(page, "light-host-dashboard-phone", PHONE);
});
