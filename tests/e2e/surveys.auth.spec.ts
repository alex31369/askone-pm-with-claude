import { randomUUID } from "node:crypto";
import { expectDialogGeometry } from "./support/overlay";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { readAuthSeed, signInAsHost, type TestHost } from "./support/host";
import { insert, remove, rpc, select } from "./support/seeded";
import { expectFooter } from "./support/footer";
import { showConsoleSection, unfoldSurvey } from "./support/host-disclosures";
import { cloudResponses, expectCloudGeometry } from "./support/word-cloud";
import { SURVEY_SCREENS } from "../../src/lib/surveys";

/* Real Clerk development sign-in, Next actions, phone participation and dev
 * Postgres. Fixtures supply a room without consuming another file's quota;
 * every survey write in the journey comes through the console or phone.
 * One committed response is dropped to test A11's uncertain retry. */
const seed = readAuthSeed();
const rooms: string[] = [], workspaces: string[] = [];
async function fixture(host: TestHost, prepared = false) {
  if (!host.orgId) throw new Error("Survey auth tests require the host's test organization.");
  let [workspace] = await select("workspaces", `clerk_org_id=eq.${host.orgId}&select=id`);
  if (!workspace) {
    [workspace] = await insert("workspaces", { kind: "organization", clerk_org_id: host.orgId });
    workspaces.push(String(workspace.id));
  }
  const code = `V${randomUUID().replaceAll("-", "").slice(0, 5).toUpperCase()}`;
  const [room] = await rpc(prepared ? "prepare_room" : "open_room", prepared ? {
    p_workspace_id: workspace.id, p_code: code, p_name: "Prepared survey workshop", p_moderated: true,
    p_request_id: randomUUID(), p_prepared_limit: 20, p_starts_at: null, p_starts_tz: null,
  } : {
    p_workspace_id: workspace.id, p_code: code, p_name: "Survey workshop", p_moderated: true,
    p_request_id: randomUUID(), p_participant_cap: 100, p_open_limit: 99,
  });
  rooms.push(String(room.id));
  return { id: String(room.id), code };
}
test.afterEach(async () => {
  for (const id of rooms.splice(0)) await remove("rooms", `id=eq.${id}`);
  for (const id of workspaces.splice(0)) await remove("workspaces", `id=eq.${id}`);
});
function panel(page: Page) { return page.locator(".panel").filter({ has: page.getByRole("heading", { name: "Surveys", exact: true }) }); }
function survey(page: Page, question: string) { return panel(page).getByRole("article", { name: question, exact: true }); }
function written(page: Page) {
  const pathname = new URL(page.url()).pathname;
  return page.waitForResponse(response => response.request().method() === "POST" && new URL(response.url()).pathname === pathname && !!response.request().headers()["next-action"]);
}
async function clickAndWrite(page: Page, control: Locator) {
  const saved = written(page); await control.click(); expect((await saved).status()).toBe(200);
}
async function draft(page: Page, question: string) {
  await panel(page).getByRole("button", { name: "New survey", exact: true }).click();
  const editor = page.getByRole("form", { name: "New survey", exact: true });
  await editor.getByLabel("Survey question", { exact: true }).fill(question);
  await editor.getByLabel("Option 1", { exact: true }).fill("Design");
  await editor.getByLabel("Option 2", { exact: true }).fill("Delivery");
  return editor;
}
async function phoneGeometry(page: Page) {
  expect(page.viewportSize()?.width).toBe(390);
  await expect.poll(() => page.evaluate(() => {
    const errors: string[] = [];
    if (document.documentElement.scrollWidth !== document.documentElement.clientWidth) errors.push("page overflows");
    const panels = [...document.querySelectorAll<HTMLElement>(".panel")];
    const surveys = panels.find(panel => panel.querySelector(".panel__title")?.textContent === "Surveys");
    if (!surveys) return ["missing surveys"];
    const region = surveys.getBoundingClientRect();
    if (!surveys.checkVisibility()) return ["surveys not on screen"];
    // On a phone the console shows one section at a time (call 3): with the
    // Surveys segment chosen the questions are not on screen to overlap.
    const questionPanel = panels.find(panel => panel.querySelector(".panel__head .panel__title")?.textContent === "Questions");
    const questions = questionPanel?.checkVisibility() ? questionPanel.getBoundingClientRect() : undefined;
    if (questions && region.top < questions.bottom - 1) errors.push("surveys overlap questions");
    for (const card of surveys.querySelectorAll<HTMLElement>(".survey")) {
      const box = card.getBoundingClientRect();
      if (box.left < region.left - 1 || box.right > region.right + 1) errors.push("card outside panel");
      for (const button of card.querySelectorAll("button")) {
        // A closed popover stays mounted and display:none. Its items are not
        // tap targets; checkVisibility excludes those without excusing a
        // rendered control that really is too short.
        if (!button.checkVisibility({ visibilityProperty: true })) continue;
        if (button.getBoundingClientRect().height < 44 || button.scrollWidth > button.clientWidth + 1) errors.push("button clipped or too short");
      }
    }
    return errors;
  })).toEqual([]);
}

async function editorGeometry(page: Page) {
  await expect.poll(() => page.evaluate(() => {
    const editor = document.querySelector<HTMLFormElement>('form[aria-label="Edit survey"], form[aria-label="New survey"]');
    if (!editor) return ["missing editor"];
    const errors: string[] = [];
    const bounds = editor.getBoundingClientRect();
    const segments = editor.querySelector<HTMLElement>('[aria-label="Survey mode"]')!;
    const buttons = [...segments.querySelectorAll("button")].map(button => button.getBoundingClientRect()).sort((a, b) => a.x - b.x);
    const outer = segments.getBoundingClientRect();
    if (buttons.length !== 2) errors.push("mode is not two visible segments");
    else {
      const [first, second] = buttons;
      if (Math.abs(first.top - second.top) > 1 || second.left < first.right - 1) errors.push("segments are not side by side");
      if (first.height < 44 || second.height < 44) errors.push("segments lack touch targets");
      if (Math.abs(outer.left - first.left) > 2 || Math.abs(outer.right - second.right) > 2) errors.push("segmented border does not hug choices");
    }
    const question = editor.querySelector<HTMLInputElement>('[aria-label="Survey question"]')!.getBoundingClientRect();
    for (const row of editor.querySelectorAll<HTMLElement>(".field__group--action")) {
      const input = row.querySelector("input")!.getBoundingClientRect();
      const remove = row.querySelector("button")!.getBoundingClientRect();
      if (Math.abs(input.top - remove.top) > 1 || remove.left < input.right - 1) errors.push("remove is not on trailing input edge");
      if (Math.abs(remove.width - 44) > 1 || remove.height < 44) errors.push("remove is not a square touch target");
      if (Math.abs(input.left - question.left) > 1 || input.top < question.bottom) errors.push("input column is misaligned");
    }
    for (const element of editor.querySelectorAll<HTMLElement>("input, button")) {
      const box = element.getBoundingClientRect();
      if (box.left < bounds.left - 1 || box.right > bounds.right + 1 || element.scrollWidth > element.clientWidth + 1) errors.push("editor control escapes field");
    }
    if (document.documentElement.scrollWidth !== document.documentElement.clientWidth) errors.push("page overflows");
    return errors;
  })).toEqual([]);
}

test("word-cloud editor, one-tap hiding, current Report and aggregate CSV", async ({ page }) => {
  test.setTimeout(180_000);
  const room = await fixture(seed.hostA);
  await signInAsHost(page, seed.hostA.email);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/rooms/${room.code}`);
  // A phone's console is one section at a time (call 3, owner `2026-11-07`).
  await showConsoleSection(page, "Surveys");
  await panel(page).getByRole("button", { name: "New survey", exact: true }).click();
  const editor = page.getByRole("form", { name: "New survey", exact: true });
  await editor.getByRole("button", { name: "Word cloud", exact: true }).click();
  await expect(editor.getByLabel("Survey question", { exact: true })).not.toHaveValue("");
  await expect(editor.getByLabel(/Option [0-9]/)).toHaveCount(0);
  await expect(editor.getByRole("group", { name: "Survey mode", exact: true })).toHaveCount(0);
  await editor.getByLabel("Survey question", { exact: true }).fill("What stayed with you?");
  await clickAndWrite(page, editor.getByRole("button", { name: "Create survey", exact: true }));
  await expect(editor).toHaveCount(0);
  const card = survey(page, "What stayed with you?");
  // A draft folds to one line; it opens the way a person opens it (call 3).
  await unfoldSurvey(card);
  await clickAndWrite(page, card.getByRole("button", { name: "Launch", exact: true }));
  const [row] = await select("surveys", `room_id=eq.${room.id}&select=id,kind,mode`);
  expect(row).toMatchObject({ kind: "word_cloud", mode: null });
  await cloudResponses(room.id, String(row.id), ["Clarity", "clarity", "HIDE-ME", "=SUM(A1)"]);
  await expect(card.locator(".survey__word")).toHaveCount(3, { timeout: 15_000 });
  await clickAndWrite(page, card.getByRole("button", { name: "Hide response: HIDE-ME", exact: true }));
  await expect(card.locator(".survey__submission--hidden")).toContainText("HIDE-ME");
  await expect(card.locator(".survey__cloud")).not.toContainText("HIDE-ME");
  await expectCloudGeometry(page, 2); await phoneGeometry(page);
  await rpc("close_room", { p_room_id: room.id, p_recipient_hash: randomUUID().replaceAll("-", "").repeat(2) });
  await page.reload();
  await expect(page.getByRole("heading", { name: "Report", exact: true })).toBeVisible();
  const report = page.getByRole("article", { name: "What stayed with you?", exact: true });
  await expect(report.locator(".survey__cloud")).toContainText("Clarity");
  await expect(report.locator(".survey__cloud")).not.toContainText("HIDE-ME");
  await expect(report.locator(".survey__submission--hidden")).toContainText("HIDE-ME");
  const exported = await page.request.get(`/rooms/${room.code}/export/surveys`);
  expect(exported.status()).toBe(200);
  const csv = await exported.text();
  expect(csv.split("\r\n")).toHaveLength(4); // header, two approved groups, trailing newline
  expect(csv).toContain("High end label,Response");
  expect(csv).toContain('"Clarity"'); expect(csv).toContain('"\'=SUM(A1)"');
  expect(csv).not.toContain("HIDE-ME"); expect(csv).not.toContain("participant");
  await unfoldSurvey(report);
  await clickAndWrite(page, report.getByRole("button", { name: "Hide response: =SUM(A1)", exact: true }));
  const updated = await page.request.get(`/rooms/${room.code}/export/surveys`);
  expect(await updated.text()).not.toContain("=SUM(A1)");
});

for (const type of ["Rating", "Quiz"] as const) test(`J1a ${type} defaults, editing, duplication, private Report and export`, async ({ page }) => {
  test.setTimeout(180_000);
  const room = await fixture(seed.hostA);
  await signInAsHost(page, seed.hostA.email);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/rooms/${room.code}`);
  await showConsoleSection(page, "Surveys");
  await panel(page).getByRole("button", { name: "New survey", exact: true }).click();
  const editor = page.getByRole("form", { name: "New survey", exact: true });
  await editor.getByRole("group", { name: "Survey type", exact: true }).getByRole("button", { name: type, exact: true }).click();
  const question = `J1a ${type} ${randomUUID().slice(0, 6)}`;
  await expect(editor.getByRole("textbox", { name: "Survey question", exact: true })).not.toHaveValue("");
  await editor.getByRole("textbox", { name: "Survey question", exact: true }).fill(question);
  if (type === "Rating") {
    await expect(editor.getByRole("button", { name: "1–5", exact: true })).toHaveAttribute("aria-pressed", "true");
    await expect(editor.getByLabel("Low end label (optional)", { exact: true })).toHaveValue("Not useful");
    await editor.getByRole("button", { name: "1–10", exact: true }).click();
    await editor.getByLabel("High end label (optional)", { exact: true }).fill("<script>Very useful</script>");
  } else {
    await expect(editor.getByRole("radio", { name: "Option 1 is correct", exact: true })).toBeChecked();
    await editor.getByRole("radio", { name: "Option 2 is correct", exact: true }).locator("..").click();
    await expect(editor.getByRole("radio", { name: "Option 2 is correct", exact: true })).toBeChecked();
  }
  // Results start shown (owner, 2026-10-06); this test follows a private Report, so it unticks them.
  const seeResults = editor.getByRole("checkbox", { name: "Participants see results", exact: true });
  await expect(seeResults).toBeChecked();
  await editor.locator(".check").filter({ hasText: "Participants see results" }).click();
  await expect(seeResults).not.toBeChecked();
  await clickAndWrite(page, editor.getByRole("button", { name: "Create survey", exact: true }));
  await expect(editor).toHaveCount(0);
  const [row] = await select("surveys", `room_id=eq.${room.id}&select=id,kind,correct_option_id,results_public,rating_max_label`);
  expect(row.kind).toBe(type === "Rating" ? "rating" : "choice");
  expect(row.results_public).toBe(false);
  const options = await select("survey_options", `survey_id=eq.${row.id}&select=id,score&order=position`);
  if (type === "Rating") expect(options.map(option => option.score)).toEqual([1,2,3,4,5,6,7,8,9,10]);
  else expect(row.correct_option_id).toBe(options[1].id);
  const card = survey(page, question);
  await unfoldSurvey(card);
  await card.getByRole("button", { name: "Edit", exact: true }).click();
  const editing = card.getByRole("form", { name: "Edit survey", exact: true });
  if (type === "Rating") {
    await expect(editing.getByRole("button", { name: "1–10", exact: true })).toHaveAttribute("aria-pressed", "true");
    await expect(editing.getByLabel("High end label (optional)", { exact: true })).toHaveValue("<script>Very useful</script>");
  } else await expect(editing.getByRole("radio", { name: "Option 2 is correct", exact: true })).toBeChecked();
  await editing.getByRole("button", { name: "Cancel", exact: true }).click();
  // Leaving the editor folds the draft again.
  await unfoldSurvey(card);
  await clickAndWrite(page, card.getByRole("button", { name: "Launch", exact: true }));
  await expect(card.getByRole("button", { name: "Close survey", exact: true })).toBeVisible();
  const [participant] = await rpc("join_room", { p_room_id: room.id, p_token_hash: randomUUID().replaceAll("-", "").repeat(2) });
  await rpc("answer_survey", { p_survey_id: row.id, p_participant_id: participant.id, p_option_ids: [options[1].id] });
  await clickAndWrite(page, card.getByRole("button", { name: "Close survey", exact: true }));
  await unfoldSurvey(card);
  await card.getByRole("button", { name: "More actions", exact: true }).click();
  await card.getByRole("button", { name: "Duplicate as a draft in this room", exact: true }).click();
  if (type === "Rating") await expect(editor.getByRole("button", { name: "1–10", exact: true })).toHaveAttribute("aria-pressed", "true");
  else await expect(editor.getByRole("radio", { name: "Option 2 is correct", exact: true })).toBeChecked();
  await editor.getByRole("button", { name: "Cancel", exact: true }).click();
  await rpc("close_room", { p_room_id: room.id, p_recipient_hash: randomUUID().replaceAll("-", "").repeat(2) });
  await page.reload();
  await expect(page.getByRole("heading", { name: "Report", exact: true })).toBeVisible();
  const report = page.getByRole("article", { name: question, exact: true });
  if (type === "Rating") {
    await expect(report.locator(".meter__value")).toHaveText("2.0 of 10");
    await expect(report.locator("script")).toHaveCount(0);
  } else await expect(report).toContainText("1 of 1 chose the correct answer");
  const exported = await page.request.get(`/rooms/${room.code}/export/surveys`);
  expect(exported.status()).toBe(200);
  const csv = await exported.text();
  expect(csv).toContain("Kind,Score,Correct,Average");
  expect(csv).toContain(type === "Rating" ? '"rating","2","","2"' : '"choice","","true",""');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
});

test("console creates once on uncertain retry, edits, launches, polls answers, reveals, closes and duplicates at 1280 and 390", async ({ browser }) => {
  test.setTimeout(240_000);
  const room = await fixture(seed.hostA);
  const hostContext = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const audienceContext = await browser.newContext({ viewport: { width: 390, height: 844 } });
  try {
    const host = await hostContext.newPage(), audience = await audienceContext.newPage();
    await signInAsHost(host, seed.hostA.email); await host.goto(`/rooms/${room.code}`);
    await expect(host).toHaveURL(new RegExp(`/rooms/${room.code}$`));
    await expectFooter(host);
    const question = `What next ${randomUUID().slice(0, 6)}?`;
    const editor = await draft(host, question);
    await expect(editor.getByRole("button", { name: "Single choice", exact: true })).toHaveAttribute("aria-pressed", "true");
    await expect(editor.locator("select")).toHaveCount(0);
    // Results start shown in every kind (owner, 2026-10-06); the host unticks to keep them private.
    await expect(editor.getByRole("checkbox", { name: "Participants see results", exact: true })).toBeChecked();
    // The kit hides its native checkbox; click the label a person can see. Both directions, ending
    // private, because the rest of this journey answers a private survey and then reveals it.
    await editor.locator(".check").click();
    await expect(editor.getByRole("checkbox")).not.toBeChecked();
    await editor.locator(".check").click();
    await expect(editor.getByRole("checkbox")).toBeChecked();
    await editor.locator(".check").click();
    await expect(editor.getByRole("checkbox")).not.toBeChecked();

    let dropped = false;
    const createBodies: string[] = [];
    await host.route(`**/rooms/${room.code}`, async route => {
      if (route.request().method() !== "POST" || !route.request().headers()["next-action"]) return route.continue();
      createBodies.push(route.request().postData() ?? "");
      if (dropped) return route.continue();
      dropped = true;
      const committed = await route.fetch(); expect(committed.status()).toBe(200);
      await committed.body();
      await route.abort("failed");
    });
    await editor.getByRole("button", { name: "Create survey", exact: true }).click();
    await expect(editor.getByRole("alert")).toBeVisible();
    const committed = await select("surveys", `room_id=eq.${room.id}&select=id,request_id`);
    expect(committed).toHaveLength(1);
    await clickAndWrite(host, editor.getByRole("button", { name: "Create survey", exact: true }));
    await host.unroute(`**/rooms/${room.code}`);
    await expect(editor).toHaveCount(0);
    const rows = await select("surveys", `room_id=eq.${room.id}&select=id,request_id`);
    expect(rows).toEqual(committed);
    expect(createBodies).toHaveLength(2);
    expect(createBodies[1]).toBe(createBodies[0]);
    const card = survey(host, question);
    await expect(card.getByText("Draft", { exact: true })).toBeVisible();
    await expect(card.locator(".survey__count, .survey__bar, .survey__summary")).toHaveCount(0);
    // A draft folds to one line on the console (call 3), but the one the host
    // just created renders open, so Launch is not behind a second tap (review
    // round 1, 2026-11-07). It still folds to its line and opens again by it.
    const fold = card.locator("details.survey__fold");
    await expect(fold).toHaveAttribute("open", "");
    await expect(card.getByRole("button", { name: "Edit", exact: true })).toBeVisible();
    await fold.locator("> summary").click();
    await expect(fold).not.toHaveAttribute("open", "");
    await expect(card.getByRole("button", { name: "Edit", exact: true })).toBeHidden();
    await unfoldSurvey(card);
    const edit = card.getByRole("button", { name: "Edit", exact: true });
    await expect.poll(() => edit.evaluate(button => {
      const style = getComputedStyle(button);
      return { background: style.backgroundColor, shadow: style.boxShadow };
    })).toEqual({ background: "rgba(0, 0, 0, 0)", shadow: expect.stringMatching(/inset/) });

    await card.getByRole("button", { name: "Edit", exact: true }).click();
    const editing = card.getByRole("form", { name: "Edit survey", exact: true });
    await editing.getByRole("button", { name: "Multiple choice", exact: true }).click();
    await expect(editing.getByRole("button", { name: "Single choice", exact: true })).toHaveAttribute("aria-pressed", "false");
    await expect(editing.getByRole("button", { name: "Multiple choice", exact: true })).toHaveAttribute("aria-pressed", "true");
    await editing.getByRole("button", { name: "Add option", exact: true }).click();
    await editing.getByLabel("Option 3", { exact: true }).fill("Discovery");
    await editorGeometry(host);
    await host.setViewportSize({ width: 390, height: 844 });
    await showConsoleSection(host, "Surveys");
    await editorGeometry(host);
    for (const theme of ["light", "dark"] as const) {
      await host.evaluate(theme => document.documentElement.dataset.theme = theme, theme);
      await editorGeometry(host);
    }
    const remove = editing.getByRole("button", { name: "Remove option 2", exact: true });
    await expect(remove).toHaveText("");
    await expect(remove.locator("svg")).toHaveCount(1);
    await remove.click();
    await expect(editing.getByLabel("Option 2", { exact: true })).toHaveValue("Discovery");
    await expect(editing.getByRole("button", { name: /Remove option/ })).toHaveCount(0);
    await editing.getByLabel("Option 2", { exact: true }).fill("Delivery");
    await editing.getByRole("button", { name: "Add option", exact: true }).click();
    await editing.getByLabel("Option 3", { exact: true }).fill("Discovery");
    await host.setViewportSize({ width: 1280, height: 900 });
    await clickAndWrite(host, editing.getByRole("button", { name: "Save survey", exact: true }));
    await expect(editing).toHaveCount(0);
    await expect(card.locator(".survey__option")).toHaveCount(3);

    // A second draft remains launchable while the first survey is live.
    const otherQuestion = "A second draft to launch later";
    const second = await draft(host, otherQuestion);
    await clickAndWrite(host, second.getByRole("button", { name: "Create survey", exact: true }));
    await expect(second).toHaveCount(0);
    await unfoldSurvey(card);
    await clickAndWrite(host, card.getByRole("button", { name: "Launch", exact: true }));
    await expect(card.getByText("Live survey", { exact: true })).toBeVisible();
    await expect(panel(host).locator(".survey").first()).toHaveAttribute("aria-labelledby", `survey-${rows[0].id}`);
    const secondCard = survey(host, otherQuestion);
    await unfoldSurvey(secondCard);
    await expect(secondCard.getByRole("button", { name: "Launch", exact: true })).toBeEnabled();
    await clickAndWrite(host, secondCard.getByRole("button", { name: "Launch", exact: true }));
    await expect(secondCard.getByText("Live survey", { exact: true })).toBeVisible();
    await audience.goto(`/r/${room.code}`);
    await expect(audience.locator(".survey")).toHaveCount(2);
    const audienceCard = audience.getByRole("article", { name: question, exact: true });
    for (const label of ["Design", "Discovery"]) {
      const option = audienceCard.locator(".survey__option").filter({ hasText: label });
      await option.locator(".check").click(); await expect(option.getByRole("checkbox")).toBeChecked();
    }
    const answered = audience.waitForResponse(response => response.request().method() === "POST" && response.url().endsWith("/participate") && response.request().postDataJSON()?.action === "answer");
    await audienceCard.getByRole("button", { name: "Answer", exact: true }).click();
    expect((await answered).status()).toBe(200);
    await expect(audienceCard).toContainText("Thanks — the results are hidden unless the host shares them");
    await expect(card.locator(".survey__summary")).toHaveText("1 answered · Percentages are of respondents", { timeout: 15_000 });
    await expect(card.locator(".survey__option").filter({ hasText: "Design" })).toContainText("100%");
    await clickAndWrite(host, card.locator(".check"));
    await expect(card.getByRole("checkbox", { name: "Participants see results", exact: true })).toBeChecked();
    // The tick alone overclaims while the survey is live — SQL withholds the
    // totals from anyone who has not answered, and from the wall entirely — so
    // the qualification sits on the control the host just used.
    await expect(card).toContainText("Only participants who have answered see them.");
    await expect(audienceCard.locator(".survey__bar")).toHaveCount(3, { timeout: 15_000 });

    // Closing the room closes all live surveys, and a revealed survey's totals
    // reach everyone once it is closed — so the control that ends the session is
    // also the control that puts the results on every phone and on the wall, and
    // has to say so. Asserted here because this is the only state in which the
    // sentence is true: with no live revealed survey, closing publishes nothing
    // and the plain question is the honest one (round 12, `2026-09-17`).
    // Scoped to the page head, because Cancel is a common button name and an
    // unscoped one would fail strict mode the way Save did in this same stage.
    const head = host.locator(".page__head");
    await head.getByRole("button", { name: "Close room", exact: true }).click();
    await expect(head.getByText("Stop taking questions and show the survey results?")).toBeVisible();

    // The same native modal contains the longer disclosure on a phone.
    await host.setViewportSize({ width: 390, height: 844 });
    await expectDialogGeometry(host);
    await host.setViewportSize({ width: 1280, height: 900 });

    await head.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(head.getByRole("button", { name: "Close room", exact: true })).toBeVisible();

    // Close the private sibling first so the original revealed survey remains
    // the latest-closed fallback once it closes below.
    await clickAndWrite(host, secondCard.getByRole("button", { name: "Close survey", exact: true }));
    await expect(secondCard.getByText("Closed survey", { exact: true })).toBeVisible();

    await host.setViewportSize({ width: 390, height: 844 });
    await showConsoleSection(host, "Surveys");
    await phoneGeometry(host);
    await clickAndWrite(host, card.getByRole("button", { name: "Close survey", exact: true }));
    await expect(card.getByText("Closed survey", { exact: true })).toBeVisible();
    // Closed, the reveal reaches everyone, so the live-only qualification goes.
    await expect(card).not.toContainText("Only participants who have answered see them.");
    await expect(audienceCard).toContainText("Closed survey", { timeout: 15_000 });
    await expect(audienceCard.locator("input, button")).toHaveCount(0);

    // A finished survey can leave the screens without another taking its place,
    // and come back; nothing is deleted (owner, 2026-10-03). The sibling closed
    // earlier, so no screen can show it and it offers nothing.
    await expect(card).toContainText(SURVEY_SCREENS.on);
    await expect(secondCard).toContainText(SURVEY_SCREENS.superseded);
    // Closed, both fold to one line; open them before asking what they offer.
    await expect(card.locator("details.survey__fold")).toHaveCount(1);
    await unfoldSurvey(secondCard);
    await expect(secondCard.getByRole("button", { name: /Remove from screens|Show again/ })).toHaveCount(0);
    await unfoldSurvey(card);
    await clickAndWrite(host, card.getByRole("button", { name: "Remove from screens", exact: true }));
    await expect(card).toContainText(SURVEY_SCREENS.off);
    await expect(card.locator(".survey__summary")).toHaveText("1 answered · Percentages are of respondents");
    await expect(audienceCard).toHaveCount(0, { timeout: 15_000 });
    const wall = async () => (await host.request.get(`/r/${room.code}/projector`)).text();
    expect(await wall()).not.toContain(question);
    await clickAndWrite(host, card.getByRole("button", { name: "Show again", exact: true }));
    await expect(card).toContainText(SURVEY_SCREENS.on);
    await expect(audienceCard).toContainText("Closed survey", { timeout: 15_000 });
    expect(await wall()).toContain(question);
    await expect(card.getByRole("button", { name: /Duplicate/ })).toHaveCount(0);
    await card.getByRole("button", { name: "More actions", exact: true }).click();
    await card.getByRole("group", { name: "More actions", exact: true }).getByRole("button", { name: "Duplicate as a draft in this room", exact: true }).click();
    const duplicate = host.getByRole("form", { name: "New survey", exact: true });
    await expect(duplicate.getByLabel("Survey question", { exact: true })).toHaveValue(question);
    await expect(duplicate.getByRole("button", { name: "Multiple choice", exact: true })).toHaveAttribute("aria-pressed", "true");
    await expect(duplicate.getByLabel("Option 3", { exact: true })).toHaveValue("Discovery");
    await expect(duplicate.getByRole("checkbox")).toBeChecked();
    const copy = `${question} Again`;
    await duplicate.getByLabel("Survey question", { exact: true }).fill(copy);
    await clickAndWrite(host, duplicate.getByRole("button", { name: "Create survey", exact: true }));
    const copied = survey(host, copy);
    await expect(copied.getByText("Draft", { exact: true })).toBeVisible();
    await expect(copied.locator(".survey__count, .survey__bar, .survey__summary")).toHaveCount(0);
    await unfoldSurvey(copied);
    await copied.getByRole("button", { name: "More actions", exact: true }).click();
    await copied.getByRole("button", { name: "Delete survey", exact: true }).click();
    const confirm = copied.getByRole("dialog", { name: "Delete survey", exact: true });
    await expect(confirm.getByRole("button", { name: "Cancel", exact: true })).toBeFocused();
    await phoneGeometry(host);
    await clickAndWrite(host, confirm.getByRole("button", { name: "Delete", exact: true }));
    await expect(copied).toHaveCount(0);
    const exported = await host.request.get(`/rooms/${room.code}/export/surveys`);
    expect(exported.status()).toBe(200);
    const csv = await exported.text(); expect(csv).toContain(question); expect(csv).toContain('"Design","1","1"');
    await expect(audience.getByLabel("Ask a question")).toBeEnabled();
  } finally { await hostContext.close(); await audienceContext.close(); }
});

test("a moderator drafts in a prepared room at 390px while foreign reads and both exports remain 404", async ({ browser }) => {
  test.setTimeout(180_000);
  const room = await fixture(seed.hostA, true), foreign = await fixture(seed.hostB, true);
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  try {
    const page = await context.newPage(); await signInAsHost(page, seed.moderator.email);
    await page.goto(`/rooms/${room.code}`); await expect(page).toHaveURL(new RegExp(`/rooms/${room.code}$`));
    await expectFooter(page);
    const question = "A prepared moderator survey";
    const editor = await draft(page, question);
    await editorGeometry(page);
    await clickAndWrite(page, editor.getByRole("button", { name: "Create survey", exact: true }));
    const card = survey(page, question);
    await expect(card.getByText("Draft", { exact: true })).toBeVisible();
    await unfoldSurvey(card);
    await expect(card.getByRole("button", { name: "Launch", exact: true })).toBeDisabled();
    await expect(card).toContainText("Open the room to launch this survey.");
    await expect(page.getByRole("button", { name: "Open now", exact: true })).toHaveCount(0);
    await phoneGeometry(page);
    for (const path of [`/rooms/${foreign.code}`, `/rooms/${foreign.code}/export`, `/rooms/${foreign.code}/export/surveys`, `/rooms/ZZZZZZ`, `/rooms/ZZZZZZ/export`, `/rooms/ZZZZZZ/export/surveys`, `/rooms/${room.code}/export`, `/rooms/${room.code}/export/surveys`]) {
      expect((await page.request.get(path)).status(), path).toBe(404);
    }
    // Prepared draft never leaves the member surface, even though the moderator
    // can create and edit it there.
    await page.goto(`/r/${room.code}`);
    await expect(page.locator(".survey")).toHaveCount(0);
    await expect(page.getByText(question, { exact: true })).toHaveCount(0);
  } finally { await context.close(); }
});
