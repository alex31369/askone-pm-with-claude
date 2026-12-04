import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { insert, rpc, select, update, remove } from "./support/seeded";
import { BASE_URL } from "./support/server";

const owned: string[] = [];
async function fixture() {
  const [workspace] = await insert("workspaces", { kind: "organization", clerk_org_id: `org_e2e_live_${randomUUID()}` });
  owned.push(String(workspace.id));
  const code = `Z${randomUUID().replaceAll("-", "").slice(0,5).toUpperCase()}`;
  const [room] = await rpc("open_room", { p_workspace_id: workspace.id, p_code: code, p_name: "Live regression room", p_participant_cap: 100, p_open_limit: 1, p_moderated: false });
  return { code, id: String(room.id) };
}
test.afterEach(async () => { for (const id of owned.splice(0)) await remove("workspaces", `id=eq.${id}`); });
async function ask(page: Page, text: string) {
  await page.getByLabel("Ask a question").fill(text);
  const sent = page.waitForResponse(r => r.request().method() === "POST" && r.url().endsWith("/participate"));
  await page.getByRole("button", { name: "Ask", exact: true }).click();
  expect((await sent).status()).toBe(200);
}

test("public HTML and projector exclude host notes and refuse framing/indexing", async ({ request }) => {
  const room = await fixture();
  await update("rooms", `id=eq.${room.id}`, { description: "HOST-PRIVATE-NOTE-CANARY" });
  for (const suffix of ["", "/projector"]) {
    const response = await request.get(`/r/${room.code}${suffix}`);
    expect(response.status()).toBe(200);
    expect(await response.text()).not.toContain("HOST-PRIVATE-NOTE-CANARY");
    expect(response.headers()["x-robots-tag"]).toContain("noindex");
    expect(response.headers()["x-frame-options"]).toBe("DENY");
    expect(response.headers()["content-security-policy"]).toContain("frame-ancestors 'none'");
    expect(response.headers()["content-security-policy"]).toContain("'nonce-");
  }
});

test("direct writes without a returned cookie cannot mint participants", async ({ request }) => {
  const room = await fixture();
  for (let i = 0; i < 3; i++) {
    const response = await request.post(`/r/${room.code}/participate`, { headers: { Origin: BASE_URL },
      data: { action: "ask", text: "No cookie", requestId: randomUUID() } });
    expect(response.status()).toBe(400); expect((await response.json()).error).toContain("cookies");
  }
  expect(await select("participants", `room_id=eq.${room.id}&select=id`)).toEqual([]);
});

test("another phone updates automatically and preserves its unsent draft", async ({ browser }) => {
  const room = await fixture();
  const a = await browser.newContext(), b = await browser.newContext();
  try {
    const asker = await a.newPage(), spectator = await b.newPage();
    await Promise.all([asker.goto(`${BASE_URL}/r/${room.code}`), spectator.goto(`${BASE_URL}/r/${room.code}`)]);
    await spectator.getByLabel("Ask a question").fill("My unsent draft");
    const text = "Does this appear without reloading?";
    await ask(asker,text);
    await expect(spectator.getByText(text, { exact: true })).toBeVisible({ timeout: 15_000 });
    await expect(spectator.getByLabel("Ask a question")).toHaveValue("My unsent draft");
    const [q] = await select("questions", `room_id=eq.${room.id}&select=id`);
    await rpc("set_question_pinned", { p_room_id: room.id, p_question_id: q.id, p_pinned: true });
    await expect(spectator.getByText("Up next", { exact: true })).toBeVisible({ timeout: 15_000 });
    await rpc("set_question_status", { p_room_id: room.id, p_question_id: q.id, p_from: ["approved"], p_to: "answered" });
    await expect(spectator.locator(".qrow").filter({ hasText: text })).toHaveCount(0, { timeout: 15_000 });
    const answeredView = spectator.getByRole("link", { name: "Answered (1)", exact: true });
    await expect(answeredView).toBeVisible();
    await answeredView.click();
    const row = spectator.locator(".qrow").filter({ hasText: text });
    await expect(row.getByText("Answered", { exact: true })).toBeVisible();
    await expect(row.getByRole("button", { name: /upvote/i })).toBeDisabled();
    expect(await spectator.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
  } finally { await a.close(); await b.close(); }
});

test("keeps answered questions in public history and shows the host's comment", async ({ page }) => {
  const room = await fixture();
  const [participant] = await rpc("join_room", {
    p_room_id: room.id,
    p_token_hash: randomUUID().replaceAll("-", "").repeat(2),
  });
  const text = "What did the host decide?";
  const [question] = await insert("questions", {
    room_id: room.id,
    participant_id: participant.id,
    body: text,
    status: "approved",
  });
  await rpc("save_question_answer", {
    p_room_id: room.id,
    p_question_id: question.id,
    p_answer: "Ship the smaller option on Thursday.",
    p_mark_answered: true,
  });

  await page.goto(`/r/${room.code}`);
  await expect(page.getByText(text, { exact: true })).toHaveCount(0);
  await page.getByRole("link", { name: "Answered (1)", exact: true }).click();
  await expect(page.getByText(text, { exact: true })).toBeVisible();
  await expect(page.getByText("Ship the smaller option on Thursday.", { exact: true })).toBeVisible();
});

test("per-actor flood refusal uses HTTP 429 and Retry-After", async ({ page }) => {
  const room = await fixture(); await page.goto(`/r/${room.code}`); await ask(page,"First allowed question");
  let refused = false;
  for (let i = 0; i < 13; i++) {
    const response = await page.request.post(`/r/${room.code}/participate`, { headers: { Origin: BASE_URL },
      data: { action: "ask", text: `Rate check ${i}`, requestId: randomUUID() } });
    if (response.status() === 429) {
      expect(Number(response.headers()["retry-after"])).toBeGreaterThan(0); refused = true; break;
    }
    expect(response.status()).toBe(200);
  }
  expect(refused).toBe(true);
});

test("a saved question remains visible when Top already has a full higher-ranked page", async ({ page }) => {
  const room = await fixture();
  const [participant] = await rpc("join_room", { p_room_id: room.id, p_token_hash: randomUUID().replaceAll("-", "").repeat(2) });
  await insert("questions", Array.from({ length: 51 }, (_, i) => ({ room_id: room.id,
    participant_id: participant.id, body: `Older popular question ${i}`, status: "approved", vote_count: 2,
    created_at: "2026-01-01T00:00:00Z" })));
  await page.goto(`/r/${room.code}`);
  await expect(page.locator(".qrow")).toHaveCount(50);
  const text = "My new question in a busy room";
  await ask(page, text);
  await expect(page).toHaveURL(new RegExp(`/r/${room.code}\\?sort=recent&view=audience$`));
  await page.reload();
  await expect(page.getByText(text, { exact: true })).toBeVisible();
});
