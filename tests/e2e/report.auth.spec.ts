import { unfoldSurvey, openExports, showConsoleSection } from "./support/host-disclosures";
import { createHash, randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { readAuthSeed, signInAsHost, type TestHost } from "./support/host";
import { insert, remove, rpc, select } from "./support/seeded";
import { expectFooter } from "./support/footer";
import { SURVEY_SCREENS } from "../../src/lib/surveys";

/* Real Clerk sessions, Next's normal polling, rendered geometry and development
 * Postgres. Seeded admissions/questions/votes/surveys supply known aggregates;
 * the SQL close bypasses email delivery. No provider or database is mocked. */
const seed = readAuthSeed();
const rooms: string[] = [], workspaces: string[] = [];
const SURVEY_QUESTION = "Which part of this workshop should we spend more time on when we meet again? Consider the examples, the exercises, the discussion and how you will apply them with your team next week.";
const LONG_OPTION = "A".repeat(80);
const HASH = () => createHash("sha256").update(randomUUID()).digest("hex");

async function fixture(host: TestHost) {
  if (!host.orgId) throw new Error("Report auth tests require the host's test organization.");
  let [workspace] = await select("workspaces", `clerk_org_id=eq.${host.orgId}&select=id`);
  if (!workspace) {
    [workspace] = await insert("workspaces", { kind: "organization", clerk_org_id: host.orgId });
    workspaces.push(String(workspace.id));
  }
  const code = `R${randomUUID().replaceAll("-", "").slice(0, 5).toUpperCase()}`;
  const [room] = await rpc("open_room", { p_workspace_id: workspace.id, p_code: code, p_name: "Report workshop",
    p_moderated: true, p_request_id: randomUUID(), p_participant_cap: 100, p_open_limit: 99 });
  rooms.push(String(room.id));
  return { id: String(room.id), code };
}

async function populate(room: { id: string }) {
  const actors = await Promise.all(Array.from({ length: 6 }, async () => {
    const [actor] = await rpc("join_room", { p_room_id: room.id, p_token_hash: HASH() });
    return String(actor.id);
  }));
  const [a, b, c, d, e] = actors;
  // The sixth admitted identity has no engagement. Hidden questions still count
  // toward askers/current voters, while only the upvote sum excludes them.
  const questions = await insert("questions", [
    { room_id: room.id, participant_id: a, body: "Approved report question", status: "approved", vote_count: 2 },
    { room_id: room.id, participant_id: a, body: "Waiting report question", status: "pending", vote_count: 1 },
    { room_id: room.id, participant_id: b, body: "Hidden report question", status: "hidden", vote_count: 7 },
    { room_id: room.id, participant_id: null, body: "Answered legacy report question", status: "answered", vote_count: 3 },
  ]);
  const approved = questions.find(question => question.status === "approved")!.id;
  const hidden = questions.find(question => question.status === "hidden")!.id;
  const answered = questions.find(question => question.status === "answered")!.id;
  await insert("votes", [
    { question_id: approved, participant_id: a }, { question_id: approved, participant_id: c },
    { question_id: hidden, participant_id: b }, { question_id: answered, participant_id: d },
  ]);
  const [survey] = await rpc("create_survey", { p_room_id: room.id, p_question: SURVEY_QUESTION,
    p_mode: "multiple", p_results_public: false, p_options: [LONG_OPTION, "More discussion and practical exercises"], p_request_id: randomUUID() });
  const options = await select("survey_options", `survey_id=eq.${survey.id}&select=id&order=position`);
  await rpc("launch_survey", { p_room_id: room.id, p_survey_id: survey.id });
  for (const participant of [a, d, e]) {
    await rpc("answer_survey", { p_survey_id: survey.id, p_participant_id: participant, p_option_ids: options.map(option => option.id) });
  }
  // Every survey must appear in the report, including an unlaunched draft.
  await rpc("create_survey", { p_room_id: room.id, p_question: "A draft for next time", p_mode: "single",
    p_results_public: false, p_options: ["First choice", "Second choice"], p_request_id: randomUUID() });
  return { approved: String(approved) };
}

test.afterEach(async () => {
  for (const id of rooms.splice(0)) await remove("rooms", `id=eq.${id}`);
  for (const id of workspaces.splice(0)) await remove("workspaces", `id=eq.${id}`);
});

function report(page: Page) { return page.getByRole("region", { name: "Report", exact: true }); }
function meter(page: Page, label: string) {
  return report(page).locator(".meter").filter({ has: page.locator(".label").filter({ hasText: new RegExp(`^${label}$`) }) });
}
async function phoneGeometry(page: Page) {
  expect(page.viewportSize()?.width).toBe(390);
  await expect.poll(() => page.evaluate(() => {
    const errors: string[] = [];
    const report = document.querySelector<HTMLElement>('[aria-labelledby="room-report-title"]');
    if (!report) return ["missing report"];
    const region = report.getBoundingClientRect();
    const meters = [...report.querySelectorAll<HTMLElement>(".meter")];
    const box = (name: string) => meters.find(meter => meter.querySelector(".label")?.textContent === name)!.getBoundingClientRect();
    const participants = box("Participants"), engagement = box("Engagement"), approved = box("Approved");
    if (Math.abs(participants.top - engagement.top) > 1 || engagement.left < participants.right - 1) errors.push("headline meters are not side by side");
    if (approved.top <= participants.bottom) errors.push("question counts overlap headline");
    const upvotes = box("Upvotes"), voters = box("Voting now");
    if (Math.abs(upvotes.left - voters.left) > 1 || voters.top < upvotes.bottom - 1) errors.push("participation counts do not wrap");
    for (const element of report.querySelectorAll<HTMLElement>(".meter, .survey, .survey__question, .survey__option, .panel__note, a, .check")) {
      const bounds = element.getBoundingClientRect();
      if (bounds.left < region.left - 1 || bounds.right > region.right + 1 || element.scrollWidth > element.clientWidth + 1) errors.push("report content escapes panel");
      if (element.matches("a, .check") && bounds.height < 44) errors.push("report control is too short");
    }
    const info = [...document.querySelectorAll<HTMLElement>(".panel")].find(panel => panel.querySelector(".panel__title")?.textContent === "Not taking questions")?.getBoundingClientRect();
    if (!info || info.top < region.bottom - 1) errors.push("closed details overlap report");
    if (document.documentElement.scrollWidth !== document.documentElement.clientWidth) errors.push("page overflows");
    return errors;
  })).toEqual([]);
}

async function knownCounts(page: Page) {
  for (const [label, value] of Object.entries({ Participants: "6", Engagement: "83%", Approved: "1", Answered: "1", Waiting: "1", Hidden: "1", Upvotes: "6", Askers: "2", "Voting now": "4" })) {
    await expect(meter(page, label).locator(".meter__value"), label).toHaveText(value);
  }
  await expect(meter(page, "Engagement")).toContainText("5 of 6 engaged");
  const survey = report(page).getByRole("article", { name: SURVEY_QUESTION, exact: true });
  await expect(survey.locator(".survey__summary")).toHaveText("3 answered · Percentages are of respondents");
  await expect(survey.locator(".survey__count")).toHaveText(["3 · 100%", "3 · 100%"]);
  const draft = report(page).getByRole("article", { name: "A draft for next time", exact: true });
  await expect(draft.locator(".survey__label")).toHaveText(["First choice", "Second choice"]);
  await expect(draft.locator(".survey__count, .survey__bar, .survey__summary")).toHaveCount(0);
  await expect(report(page)).toContainText("Figures are current. Moderation after closing can change them.");
}

test("closed Report reads current private aggregates for admin and moderator, with permission-gated exports at 1280 and 390", async ({ browser }) => {
  test.setTimeout(240_000);
  const room = await fixture(seed.hostA), foreign = await fixture(seed.hostB), empty = await fixture(seed.hostA);
  const { approved } = await populate(room);
  const adminContext = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const moderatorContext = await browser.newContext({ viewport: { width: 390, height: 844 } });
  try {
    const admin = await adminContext.newPage();
    await signInAsHost(admin, seed.hostA.email); await admin.goto(`/rooms/${room.code}`);
    await expect(admin).toHaveURL(new RegExp(`/rooms/${room.code}$`));
    await expect(report(admin)).toHaveCount(0);
    await expect(admin.getByText("Active now", { exact: true })).toBeVisible();
    // Poll the same open console into its closed state without an email action.
    await rpc("close_room", { p_room_id: room.id, p_recipient_hash: HASH() });
    await expect(report(admin)).toBeVisible({ timeout: 15_000 });
    await expect(admin.getByText("Active now", { exact: true })).toHaveCount(0);
    await knownCounts(admin);
    await expectFooter(admin);
    await expect(admin.getByRole("article", { name: SURVEY_QUESTION, exact: true })).toHaveCount(1);
    await expect(admin.getByRole("article", { name: "A draft for next time", exact: true })).toHaveCount(1);
    await expect(admin.getByRole("heading", { name: "Surveys", exact: true })).toHaveCount(0);
    await expect(admin.getByRole("button", { name: /Duplicate as a draft|New survey|Launch|Show QR/ })).toHaveCount(0);
    await expect(admin.locator(".qr, .marquee")).toHaveCount(0);
    const read = admin.getByRole("link", { name: "Read the Q&A", exact: true });
    await expect(read).toHaveAttribute("href", `/r/${room.code}`);
    await expect(admin.getByText("The Q&A stays readable after the room closes.", { exact: false })).toBeVisible();
    const opened = admin.waitForEvent("popup");
    await read.click();
    const reader = await opened;
    await expect(reader).toHaveURL(new RegExp(`/r/${room.code}$`));
    await expect(reader.getByText("Approved report question", { exact: true })).toBeVisible();
    await expect(reader.getByLabel("Ask a question", { exact: true })).toBeDisabled();
    await expectFooter(reader);
    await reader.close();
    await openExports(admin);
    for (const [name, path] of [["Export Q&A", "export"], ["Export surveys", "export/surveys"]]) {
      await expect(admin.locator(".page__head").getByRole("link", { name, exact: true })).toHaveAttribute("href", `/rooms/${room.code}/${path}`);
      await expect(admin.getByRole("link", { name, exact: true })).toHaveCount(1);
    }
    await admin.keyboard.press("Escape");
    await expect.poll(() => admin.evaluate(() => {
      const meters = [...document.querySelectorAll('[aria-labelledby="room-report-title"] .meter')];
      const box = (name: string) => meters.find(meter => meter.querySelector(".label")?.textContent === name)!.getBoundingClientRect();
      return Math.abs(box("Upvotes").top - box("Voting now").top);
    })).toBeLessThanOrEqual(1);
    await admin.setViewportSize({ width: 390, height: 844 });
    // The Report's surveys fold to one line (call 3); geometry is read with
    // them open, so it measures what a person who opens them sees.
    for (const card of await report(admin).locator(".survey").all()) await unfoldSurvey(card);
    await phoneGeometry(admin);
    expect(await admin.locator("[id]").evaluateAll(elements => {
      const ids = elements.map(element => element.id); return new Set(ids).size === ids.length;
    })).toBe(true);

    const moderator = await moderatorContext.newPage();
    await signInAsHost(moderator, seed.moderator.email); await moderator.goto(`/rooms/${room.code}`);
    await knownCounts(moderator);
    for (const card of await report(moderator).locator(".survey").all()) await unfoldSurvey(card);
    await phoneGeometry(moderator);
    await expectFooter(moderator);
    const result = report(moderator).getByRole("article", { name: SURVEY_QUESTION, exact: true });
    // Closing the room closed this survey last, so it is the batch the wall
    // draws from; created private, it is off the screens until shown.
    await expect(result).toContainText(SURVEY_SCREENS.off);
    const revealed = moderator.waitForResponse(response => response.request().method() === "POST"
      && new URL(response.url()).pathname === `/rooms/${room.code}` && !!response.request().headers()["next-action"]);
    await result.getByRole("button", { name: "Show again", exact: true }).click();
    expect((await revealed).status()).toBe(200);
    await expect(result).toContainText(SURVEY_SCREENS.on);
    await expect(result.getByRole("button", { name: "Remove from screens", exact: true })).toBeVisible();
    await expect(moderator.getByRole("article", { name: SURVEY_QUESTION, exact: true })).toHaveCount(1);
    await expect(moderator.locator('a[href*="/export"]')).toHaveCount(0);
    for (const path of [`/rooms/${foreign.code}`, "/rooms/ZZZZZZ", `/rooms/${room.code}/export`, `/rooms/${room.code}/export/surveys`]) {
      expect((await moderator.request.get(path)).status(), path).toBe(404);
    }
    // Post-close moderation remains allowed; the next poll must reflect it. On
    // a phone the moderator goes to Questions for the row, then back to the
    // Report for its count (call 3: one section at a time).
    await showConsoleSection(moderator, "Questions");
    const question = moderator.locator(".qrow").filter({ hasText: "Approved report question" });
    const committed = moderator.waitForResponse(response => response.request().method() === "POST"
      && new URL(response.url()).pathname === `/rooms/${room.code}` && !!response.request().headers()["next-action"]);
    await question.getByRole("button", { name: "Mark answered", exact: true }).click();
    expect((await committed).status()).toBe(200);
    await showConsoleSection(moderator, "Report");
    await expect(meter(moderator, "Answered").locator(".meter__value")).toHaveText("2", { timeout: 15_000 });
    await expect(meter(moderator, "Approved").locator(".meter__value")).toHaveText("0");
    expect((await select("questions", `id=eq.${approved}&select=status`))[0].status).toBe("answered");

    await rpc("close_room", { p_room_id: empty.id, p_recipient_hash: HASH() });
    await admin.goto(`/rooms/${empty.code}`);
    await expect(meter(admin, "Participants").locator(".meter__value")).toHaveText("0");
    await expect(meter(admin, "Engagement").locator(".meter__value")).toHaveText("—");
    await expect(report(admin)).not.toContainText("0%");
    await expect(report(admin)).toContainText("No surveys in this room.");
  } finally { await adminContext.close(); await moderatorContext.close(); }
});
