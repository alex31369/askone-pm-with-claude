import { randomUUID } from "node:crypto";
import { expect, test, type Page, type Request } from "@playwright/test";
import { focusRingFailure, tabThroughRings } from "./support/focus-rings";
import { insert, remove, rpc, select } from "./support/seeded";

/* Where the keyboard is, a participant must see it, and it must stay where
   they left it. The ring checks are in `./support/focus-rings.ts`; the
   console's walk is `focus-rings.auth.spec.ts`. */

const owned: string[] = [];
test.afterEach(async () => { for (const id of owned.splice(0)) await remove("workspaces", `id=eq.${id}`); });

/* The room page's first request from the client is its cookie bootstrap, sent
   from a mount effect: once it answers, React has hydrated, and a key press
   reaches a handler. A press before that lands on server HTML and does nothing. */
function hydrated(page: Page, code: string) {
  return page.waitForResponse(response => response.request().method() === "POST"
    && new URL(response.url()).pathname === `/r/${code}/participate`
    && (response.request().postData() ?? "").includes('"action":"prepare"'));
}

async function room() {
  const [workspace] = await insert("workspaces", { kind: "organization", clerk_org_id: `org_e2e_rings_${randomUUID()}` });
  owned.push(String(workspace.id));
  const code = `R${randomUUID().replaceAll("-", "").slice(0, 5).toUpperCase()}`;
  const [created] = await rpc("open_room", { p_workspace_id: workspace.id, p_code: code, p_name: "Focus ring room",
    p_participant_cap: 100, p_open_limit: 1, p_moderated: false });
  const [author] = await rpc("join_room", { p_room_id: created.id, p_token_hash: randomUUID().replaceAll("-", "").repeat(2) });
  const questions = await insert("questions", [
    { room_id: created.id, participant_id: author.id, body: "Which session runs after lunch?", status: "approved", vote_count: 3 },
    { room_id: created.id, participant_id: author.id, body: "Will the slides be shared afterwards?", status: "approved", vote_count: 1 },
  ]);
  const [survey] = await rpc("create_survey", { p_room_id: created.id, p_question: "Which track are you following?",
    p_mode: "single", p_results_public: true, p_options: ["Design", "Engineering", "Research"], p_request_id: randomUUID() });
  await rpc("launch_survey", { p_room_id: created.id, p_survey_id: survey.id });
  return { code, roomId: String(created.id), question: String(questions[0].id) };
}

test("every control a keyboard reaches on the room page shows its whole ring", async ({ page }) => {
  const { code } = await room();
  for (const width of [390, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    const ready = hydrated(page, code);
    await page.goto(`/r/${code}`);
    await ready;
    await expect(page.getByRole("button", { name: "Upvote this question" }).first()).toBeVisible();
    const stops = await tabThroughRings(page, `room page at ${width}`);
    // Positive controls: the walk reached the controls this page is for, down
    // to the ask box after the feed, so a walk that ends early cannot pass.
    expect(stops.filter(stop => stop.startsWith("button.vote")), `votes reached at ${width}`).toHaveLength(2);
    // A participant answers with native radios: the group is one stop.
    expect(stops.some(stop => stop.startsWith("input[type=radio]")), `survey choices reached at ${width}`).toBe(true);
    for (const view of [/\.tab\b[^"]*"Live"$/, /\.tab\b[^"]*"Answered \(0\)"$/]) {
      expect(stops.some(stop => view.test(stop)), `${view} reached at ${width}`).toBe(true);
    }
    expect(stops.some(stop => stop.startsWith("textarea.field__input")), `the ask box reached at ${width}`).toBe(true);
  }
});

test("a closed disclosure's ring is drawn inside the panel that clips it", async ({ page }) => {
  const { code } = await room();
  const ready = hydrated(page, code);
  await page.goto(`/r/${code}`);
  await ready;
  // The console's disclosure, drawn by the same stylesheet; the room page renders none.
  await page.evaluate(() => {
    const holder = document.createElement("div");
    holder.innerHTML = '<details class="panel panel--disclosure" id="ring-disclosure"><summary class="panel__summary">'
      + '<h2 class="panel__title">Room settings</h2><span class="panel__note">Name, moderation, description</span></summary><p>Body</p></details>';
    document.querySelector(".screen")!.appendChild(holder);
  });
  await page.keyboard.press("Shift");
  await page.locator("#ring-disclosure > summary").focus();
  expect(await focusRingFailure(page)).toBeNull();
});

/* While a vote saves, the button refuses a second press but keeps focus and
   its whole ring. It was `disabled` until L35, and Chromium moves focus to the
   body when the focused button is disabled, so a second Space to take the vote
   back did nothing (review 013-30 #2, BACKLOG 35). The save is held open here,
   so what is read is the pending state itself (review 013-31 #1 and #2). */
test("a keyboard voter keeps focus and its ring while the vote saves, and can take it back", async ({ page }) => {
  const { code, question } = await room();
  const participate = `/r/${code}/participate`;
  const isVote = (request: Request) => request.method() === "POST" && new URL(request.url()).pathname === participate
    && (request.postData() ?? "").includes('"action":"vote"');
  const sent: string[] = [];
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  await page.route(`**${participate}`, async route => {
    if (!isVote(route.request())) return route.continue();
    sent.push(route.request().postData() ?? "");
    await held;
    await route.continue();
  });
  const ready = hydrated(page, code);
  await page.goto(`/r/${code}`);
  await ready;
  const vote = page.getByRole("article").filter({ hasText: "Which session runs after lunch?" }).locator(".vote");
  const count = async () => Number((await select("questions", `id=eq.${question}&select=vote_count`))[0].vote_count);

  await vote.focus();
  await page.keyboard.press("Space");
  await expect.poll(() => sent.length, "the vote is sent, and held").toBe(1);
  await expect(vote).toHaveAttribute("aria-disabled", "true");
  await expect(vote).toHaveAttribute("aria-pressed", "true");
  await expect(vote, "focus stays on the vote while it saves").toBeFocused();
  expect(await focusRingFailure(page), "its ring is whole, at full strength, while it saves").toBeNull();
  await page.keyboard.press("Space");

  let saved = page.waitForResponse(response => isVote(response.request()));
  release();
  expect((await saved).status()).toBe(200);
  await expect(vote).not.toHaveAttribute("aria-disabled");
  await expect(vote).toHaveAttribute("aria-pressed", "true");
  await expect(vote, "focus stays on the vote after it saves").toBeFocused();
  expect(sent, "the press while it saved sent nothing").toHaveLength(1);
  expect(await count()).toBe(4);

  saved = page.waitForResponse(response => isVote(response.request()));
  await page.keyboard.press("Space");
  expect((await saved).status()).toBe(200);
  await expect(vote).toHaveAttribute("aria-pressed", "false");
  await expect(vote).not.toHaveAttribute("aria-disabled");
  await expect(vote).toBeFocused();
  expect(sent).toHaveLength(2);
  expect(await count()).toBe(3);
});
