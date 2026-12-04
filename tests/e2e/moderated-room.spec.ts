import { expect, test } from "@playwright/test";
import { readSeed } from "./support/seeded";

/* A moderated room, from the only side that needs no account: the participant's.
 *
 * Questions in an organization's room start `pending`, and a
 * moderator approves or rejects them "before they appear to other participants
 * or on the projector". *Other* is the load-bearing word, and these tests pin
 * both halves of it: what a visitor may not see, and what they still may.
 *
 * The moderator's own side of this is in `host-session.auth.spec.ts`, where
 * there is a real Clerk session to hold the permission. */

const seed = readSeed();

function row(text: string) {
  return (page: import("@playwright/test").Page) =>
    page.locator(".qrow").filter({ hasText: text });
}

const approved = row(seed.moderatedApproved);
const pending = row(seed.moderatedPending);

test("shows an approved question and no sign of anyone else's waiting one", async ({ page }) => {
  // `queue` is the moderator's SQL view name, not a public URL capability.
  // A hand-edited parameter falls back to Live and still cannot disclose the
  // pending row below.
  await page.goto(`/r/${seed.moderatedCode}?view=queue`);

  await expect(approved(page)).toBeVisible();
  await expect(pending(page)).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Live", exact: true })).toHaveAttribute("aria-current", "page");

  // Not merely hidden by CSS — absent from the document. The filter is the
  // server's `.in("status", …)`, not a class (`src/lib/rooms.ts`).
  expect(await page.content()).not.toContain(seed.moderatedPending);
});

test("keeps a waiting question off the projector too", async ({ page }) => {
  await page.goto(`/r/${seed.moderatedCode}/projector`);

  await expect(page.getByText(seed.moderatedApproved)).toBeVisible();
  expect(await page.content()).not.toContain(seed.moderatedPending);
});

/* The one above passes for a weak reason: the waiting question belongs to a
   seeded participant this browser has never been, so *any* implementation
   hides it. The real case is the host's own browser — they join their own room
   from the laptop that drives the screen, ask something to check it works, and
   then open the projector in the same browser.
 *
 * `roomView` shows a visitor their own waiting question, which is right on a
 * phone and catastrophic on a wall: the projector was reading it, so
 * a question no moderator had approved was on the screen in front of the room.
 * The projector reads `projectorView` now, which takes no cookie at all.
 * (`2026-09-04`.) */
test("keeps my own waiting question off the projector, in my own browser", async ({ page }) => {
  const mine = `Does my own pending question reach the wall? ${Date.now()}`;

  // Become a participant of this room, with a cookie, and ask.
  await page.goto(`/r/${seed.moderatedCode}`);
  await page.getByLabel("Ask a question").fill(mine);
  // Wait for the server, not the pixels: the row appears optimistically, and a
  // navigation before the write lands would cancel it.
  const posted = page.waitForResponse(
    (r) => r.request().method() === "POST" && r.url().endsWith("/participate") && r.url().includes(seed.moderatedCode),
  );
  await page.getByRole("button", { name: "Ask" }).click();
  await posted;

  // On my own phone it is visible, and marked as waiting — that is the point
  // of showing it to me at all.
  await expect(page.locator(".qrow").filter({ hasText: mine })).toBeVisible();

  // On the wall, in the very same browser, it does not exist.
  await page.goto(`/r/${seed.moderatedCode}/projector`);
  await expect(page.getByText(seed.moderatedApproved)).toBeVisible();
  expect(await page.content()).not.toContain(mine);
});

test("tells someone asking that a moderated question is reviewed first", async ({ page }) => {
  await page.goto(`/r/${seed.moderatedCode}`);
  await expect(page.getByText("Reviewed before it appears")).toBeVisible();
});

test("keeps a new question in front of the person who asked it, marked as waiting", async ({
  page,
}) => {
  const mine = "Does my own question stay in front of me while it waits?";
  await page.goto(`/r/${seed.moderatedCode}`);

  await page.getByLabel("Ask a question").fill(mine);
  const asked = page.waitForResponse(
    (r) => r.request().method() === "POST" && r.url().endsWith("/participate") && r.url().includes(`/r/${seed.moderatedCode}`),
  );
  await page.getByRole("button", { name: "Ask" }).click();
  await asked;
  await page.reload();

  // Their own, still theirs, and honest about where it is.
  const ours = page.locator(".qrow").filter({ hasText: mine });
  await expect(ours).toBeVisible();
  await expect(ours.getByText("Waiting for the host")).toBeVisible();
  await expect(ours.getByText("only you can see it")).toBeVisible();

  // The counter counts what the room can see, so it does not count this one.
  await expect(page.locator(".strip__stat").filter({ hasText: "Questions" })).toContainText("1");

  // And it is nobody else's: a second visitor, with their own cookie jar.
  const other = await page.context().browser()!.newContext();
  const stranger = await other.newPage();
  await stranger.goto(`/r/${seed.moderatedCode}`);
  await expect(stranger.locator(".qrow").filter({ hasText: mine })).toHaveCount(0);
  expect(await stranger.content()).not.toContain(mine);
  await other.close();
});

/* ── the cookie gate ────────────────────────────────────────────────────── */

/* An anonymous participant must have cookies enabled to reach
   an open room, because their identity has to stay enforceable. Without a
   cookie every action would mint a new participant: one person could vote as
   often as they reloaded, and a ban would mean nothing.

   `navigator.cookieEnabled` is what the page reads, so that is what these tests
   move. It is the explanation rather than the enforcement — the enforcement is
   that there is no token — but a room that silently misbehaved would be worse
   than one that says why. */

test.describe("with cookies switched off", () => {
  test("an open room asks for cookies instead of offering a queue", async ({ browser }) => {
    const context = await browser.newContext();
    await context.addInitScript(() => {
      Object.defineProperty(Navigator.prototype, "cookieEnabled", {
        get: () => false,
        configurable: true,
      });
    });
    const page = await context.newPage();
    await page.goto(`/r/${seed.code}`);

    await expect(page.getByText("Turn cookies on to join this room.")).toBeVisible();
    await expect(page.getByLabel("Ask a question")).toHaveCount(0);
    await expect(page.getByRole("button", { name: /upvote/i })).toHaveCount(0);

    // It explains what the cookie is for, because "enable cookies" alone reads
    // like a tracking demand and this one is not.
    await expect(page.getByText(/no account, no name, no tracking/)).toBeVisible();

    await context.close();
  });

  test("a closed room still reads, because reading needs no identity", async ({ browser }) => {
    const context = await browser.newContext();
    await context.addInitScript(() => {
      Object.defineProperty(Navigator.prototype, "cookieEnabled", {
        get: () => false,
        configurable: true,
      });
    });
    const page = await context.newPage();
    await page.goto(`/r/${seed.closedCode}`);

    await expect(page.getByText(seed.closedQuestion)).toBeVisible();
    await expect(page.getByText("Turn cookies on to join this room.")).toHaveCount(0);

    await context.close();
  });
});
