import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { insert, remove, rpc, select } from "./support/seeded";
import { BASE_URL } from "./support/server";
import { createCloud, cloudResponses, expectCloudGeometry } from "./support/word-cloud";

// Real anonymous cookie, browser, server transport and development DB; fixture host.
const owned: string[] = [];
const QUESTION = "One word you are taking away?";
test.afterEach(async () => { for (const id of owned.splice(0)) await remove("workspaces", `id=eq.${id}`); });
async function fixture(resultsPublic = true) {
  const [workspace] = await insert("workspaces", { kind: "organization", clerk_org_id: `org_cloud_${randomUUID()}` });
  owned.push(String(workspace.id));
  const code = `C${randomUUID().replaceAll("-", "").slice(0, 5).toUpperCase()}`;
  const [room] = await rpc("open_room", { p_workspace_id: workspace.id, p_code: code, p_name: "Word-cloud workshop", p_moderated: true, p_participant_cap: 100, p_open_limit: 1 });
  const surveyId = await createCloud(String(room.id), QUESTION, resultsPublic);
  return { code, id: String(room.id), surveyId, question: QUESTION };
}
function survey(page: Page, question = QUESTION) { return page.getByRole("article", { name: question, exact: true }); }
test("a private live cloud accepts an answer, hides every word, reveals without re-answering and stays answerable when hidden again", async ({ page, browser, request }) => {
  test.setTimeout(180_000);
  const room = await fixture(false);
  const data = { action: "word_cloud", surveyId: room.surveyId, text: "Private anchor word" };
  const noCookie = await request.post(`/r/${room.code}/participate`, { headers: { Origin: BASE_URL }, data });
  expect(noCookie.status()).toBe(400); expect((await noCookie.json()).error).toContain("cookies");
  const context = await browser.newContext({ baseURL: BASE_URL, viewport: { width: 1920, height: 1080 } });
  try {
    const unanswered = await context.newPage();
    const wall = await context.newPage();
    await page.goto(`/r/${room.code}`); await unanswered.goto(`/r/${room.code}`); await wall.goto(`/r/${room.code}/projector`);
    await expect(page.getByLabel("Your response", { exact: true })).toBeVisible();
    await expect(unanswered.getByLabel("Your response", { exact: true })).toBeVisible();
    await expect(wall.getByText("Add your response on your phone.", { exact: true })).toBeVisible();
    await page.getByLabel("Your response", { exact: true }).fill(data.text);
    const saved = page.waitForResponse(response => response.request().method() === "POST" && response.url().endsWith("/participate"));
    await survey(page, room.question).getByRole("button", { name: "Answer", exact: true }).click();
    expect((await saved).status()).toBe(200);
    await expect(page.getByText("Thanks — your response is saved.", { exact: true })).toBeVisible();
    for (const surface of [page, unanswered, wall]) {
      await surface.reload();
      const card = survey(surface, room.question);
      await expect(card).toBeVisible();
      await expect(card.locator(".survey__cloud, .survey__summary, .survey__word")).toHaveCount(0);
      await expect(surface.getByText(data.text, { exact: true })).toHaveCount(0);
      expect(await (await surface.request.get(new URL(surface.url()).pathname, { headers: { RSC: "1" } })).text()).not.toContain(data.text);
    }
    await expect(page.getByText("Thanks — your response is saved.", { exact: true })).toBeVisible();
    await expect(page.getByLabel("Your response", { exact: true })).toHaveCount(0);
    await expect(unanswered.getByLabel("Your response", { exact: true })).toBeVisible();

    for (const [text, status] of [[data.text, 200], ["Changed", 400]] as const)
      expect((await page.request.post(`/r/${room.code}/participate`, { headers: { Origin: BASE_URL }, data: { ...data, text } })).status()).toBe(status);
    expect(await select("survey_text_answers", `survey_id=eq.${room.surveyId}&select=participant_id`)).toHaveLength(1);

    await rpc("set_survey_results_public", { p_room_id: room.id, p_survey_id: room.surveyId, p_public: true });
    for (const surface of [page, unanswered, wall]) {
      await surface.reload();
      const card = survey(surface, room.question);
      await expect(card.locator(".survey__cloud")).toContainText(data.text);
      await expect(card.locator("script")).toHaveCount(0);
      await expectCloudGeometry(surface, 1);
    }

    await rpc("set_survey_results_public", { p_room_id: room.id, p_survey_id: room.surveyId, p_public: false });
    for (const surface of [page, unanswered, wall]) {
      await surface.reload();
      const card = survey(surface, room.question);
      await expect(card).toBeVisible();
      await expect(card.locator(".survey__cloud, .survey__summary, .survey__word")).toHaveCount(0);
      await expect(surface.getByText(data.text, { exact: true })).toHaveCount(0);
    }
    await expect(page.getByText("Thanks — your response is saved.", { exact: true })).toBeVisible();
    await expect(unanswered.getByLabel("Your response", { exact: true })).toBeVisible();

    await rpc("close_survey", { p_room_id: room.id, p_survey_id: room.surveyId });
    for (const surface of [page, unanswered, wall]) { await surface.reload(); await expect(surface.locator(".survey")).toHaveCount(0); }
  } finally { await context.close(); }
});

test("a revealed live cloud paints the returned word before any refresh completes", async ({ page }) => {
  const room = await fixture(true);
  const text = "Clarity";
  await page.goto(`/r/${room.code}`);
  await page.getByLabel("Your response", { exact: true }).fill(text);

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
    // Same teardown race as `surveys.spec.ts`: the `finally` releases the gate
    // and unroutes together, so this route can already be disposed when the
    // parked handler resumes. See the note there for why this is safe to drop.
    await route.continue().catch(() => {});
  });
  try {
    const saved = page.waitForResponse(response => response.request().method() === "POST"
      && response.url().endsWith("/participate") && response.request().postDataJSON()?.action === "word_cloud");
    await survey(page, room.question).getByRole("button", { name: "Answer", exact: true }).click();
    const response = await saved;
    expect(response.status()).toBe(200);
    const body = await response.json();
    expect(Object.keys(body).sort()).toEqual(["ok", "survey"]);
    expect(body).toMatchObject({ ok: true, survey: { id: room.surveyId, answered: true,
      disclosure: { state: "visible", aggregate: { respondents: 1, words: [{ word: text, count: 1 }] } } } });
    await expect.poll(() => refreshHeld).toBe(true);
    await expect(survey(page, room.question).locator(".survey__word").filter({ hasText: text })).toBeVisible();
    await expect(survey(page, room.question).getByLabel("1 response", { exact: true })).toBeVisible();
  } finally {
    releaseRefresh();
    await page.unroute(refreshPattern);
  }
});

for (const density of ["long", "fifty"] as const) test(`cloud ${density} fits phone through very wide projector`, async ({ page }) => {
  test.setTimeout(180_000);
  const room = await fixture();
  const words = density === "long" ? ["W".repeat(40)] : Array.from({ length: 50 }, (_, i) => `Distinct ${i + 1}`);
  await cloudResponses(room.id, room.surveyId, words);
  for (const path of [`/r/${room.code}`, `/r/${room.code}/projector`]) {
    await page.goto(path);
    for (const width of [390, 768, 1280, 1920, 3840]) {
      await page.setViewportSize({ width, height: 1000 }); await expectCloudGeometry(page, words.length);
    }
    await expect(survey(page, room.question).locator(".survey__word--base")).toHaveCount(words.length);
  }
});
