import { WALL_EMPTY_TITLE } from "../../src/components/screens/ProjectorScreen";
import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { insert, readSeed, remove, rpc } from "./support/seeded";
import { UNKNOWABLE_OF_A_FILTERED_FEED } from "../support/claims";

/* The journey a stranger takes: open the link on a phone, ask, toggle an
   upvote, and come back to the same room as the same person.
   No account, no secret, nothing to install — which is why this suite runs in
   CI while the host's mile does not. */

const seed = readSeed();
const ROOM = `/r/${seed.code}`;
const ATTACK = "<script>alert('xss')</script>";

/** The room's own POST — a Server Action. A vote and a question are optimistic
 *  on screen, so a test that reloads on the optimistic state cancels the write
 *  it was about to check. Wait for the server to answer, not for the pixels.
 *  (`2026-08-27`, building `004`.) */
function written(page: Page) {
  return page.waitForResponse(
    (r) => r.request().method() === "POST" && r.url().endsWith("/participate") && r.url().includes(`/r/${seed.code}`),
  );
}

/** Nothing a participant types may ever become a dialog. */
function refuseDialogs(page: Page) {
  page.on("dialog", async (dialog) => {
    await dialog.dismiss();
    throw new Error(`A question became a dialog: ${dialog.message()}`);
  });
}

test.describe("a participant with a phone", () => {
  test("joins with no account and sees the room", async ({ page }) => {
    refuseDialogs(page);
    await page.goto(ROOM);

    await expect(page.getByText("Cohort 12 — Week 3 Q&A")).toBeVisible();
    await expect(page.getByText(seed.question)).toBeVisible();
    // Nothing asked them to sign in, and nothing offered to.
    await expect(page.getByRole("button", { name: /sign in/i })).toHaveCount(0);
  });

  test("fits a phone, with no sideways scroll and a reachable send", async ({ page }) => {
    await page.goto(ROOM);
    const viewport = page.viewportSize()!;

    const overflow = await page.evaluate(() => document.documentElement.scrollWidth);
    expect(overflow).toBeLessThanOrEqual(viewport.width);

    const send = page.getByRole("button", { name: "Ask" });
    const box = (await send.boundingBox())!;
    expect(box.height).toBeGreaterThanOrEqual(44);
    expect(box.y + box.height).toBeLessThanOrEqual(viewport.height);
  });

  test("asks a question, and markup arrives as text", async ({ page }) => {
    refuseDialogs(page);
    await page.goto(ROOM);

    let releasePost!: () => void;
    const heldPost = new Promise<void>((resolve) => {
      releasePost = resolve;
    });
    await page.route(`**/r/${seed.code}`, async (route) => {
      if (route.request().method() === "POST") await heldPost;
      await route.continue();
    });

    await page.getByLabel("Ask a question").fill(ATTACK);
    const posted = written(page);
    await page.getByLabel("Ask a question").press("Enter");

    // It is already in the queue, with the asker's automatic vote, while the
    // request is deliberately held before it reaches the server.
    const optimistic = page.locator(".qrow").filter({ hasText: ATTACK });
    await expect(optimistic).toBeVisible();
    await expect(optimistic.getByRole("button", { name: /upvote/i })).toHaveText("1");
    await expect(page.getByLabel("Ask a question")).toHaveValue("");

    releasePost();
    await posted;
    await page.unroute(`**/r/${seed.code}`);

    const asked = page.getByText(ATTACK, { exact: true });
    await expect(asked).toBeVisible();
    // As text in the queue, not as an element in the document.
    expect(await page.locator("script:not([src])").filter({ hasText: "xss" }).count()).toBe(0);

    // Still theirs after a reload: the same cookie is the same participant.
    await page.reload();
    await expect(page.getByText(ATTACK, { exact: true })).toBeVisible();
  });

  test("adds and removes an upvote, and keeps the final state", async ({ page }) => {
    await page.goto(ROOM);

    const row = page.locator(".qrow").filter({ hasText: seed.question });
    const vote = row.getByRole("button", { name: /upvote/i });

    await expect(vote).toHaveText("0");
    const counted = written(page);
    await vote.click();
    await expect(vote).toHaveText("1");
    await expect(vote).toHaveAttribute("aria-pressed", "true");
    await counted;

    const removed = written(page);
    await vote.click();
    await expect(vote).toHaveText("0");
    await expect(vote).toHaveAttribute("aria-pressed", "false");
    await removed;

    const restored = written(page);
    await vote.click();
    await expect(vote).toHaveText("1");
    await restored;

    // The final state lives in the database and survives a reload.
    await page.reload();
    const after = page
      .locator(".qrow")
      .filter({ hasText: seed.question })
      .getByRole("button", { name: /upvote/i });
    await expect(after).toHaveText("1");
    await expect(after).toHaveAttribute("aria-pressed", "true");
    await expect(after).toBeEnabled();
  });

  test("counts a second visitor as a second vote", async ({ browser }) => {
    const context = await browser.newContext();
    const page = await context.newPage();
    await page.goto(ROOM);

    const vote = page
      .locator(".qrow")
      .filter({ hasText: seed.question })
      .getByRole("button", { name: /upvote/i });

    await expect(vote).toHaveText("1");
    const counted = written(page);
    await vote.click();
    await expect(vote).toHaveText("2");
    await counted;

    await context.close();
  });

  test("puts a name on their questions, or stays a guest", async ({ page }) => {
    await page.goto(ROOM);

    await page.getByRole("button", { name: /Guest/ }).click();
    await page.getByLabel("Your display name").fill("Marta");
    const named = written(page);
    await page.getByRole("button", { name: "Save" }).click();
    await named;

    await expect(page.getByRole("button", { name: "Marta" })).toBeVisible();

    await page.getByLabel("Ask a question").fill("Does my name show up on this one?");
    const asked = written(page);
    await page.getByRole("button", { name: "Ask" }).click();
    await asked;

    const row = page.locator(".qrow").filter({ hasText: "Does my name show up on this one?" });
    await expect(row.getByText("Marta")).toBeVisible();
  });

  test("refuses an uncertain name and leaves the participant a guest", async ({ page }) => {
    await page.goto(ROOM);
    await page.getByRole("button", { name: /Guest/ }).click();
    await page.getByLabel("Your display name").fill("Uncertain name");
    const refused = written(page);
    await page.getByRole("button", { name: "Save" }).click();
    await refused;
    await expect(page.getByText("That name wasn’t accepted. Try another.")).toBeVisible();
    await page.getByLabel("Your display name").press("Escape");
    await expect(page.getByRole("button", { name: /Guest/ })).toBeVisible();
  });

  test("sanctions an offensive name, strips the accepted name and blocks naming", async ({ page }) => {
    await page.goto(ROOM);
    await page.getByRole("button", { name: /Guest/ }).click();
    await page.getByLabel("Your display name").fill("Visible first");
    let posted = written(page);
    await page.getByRole("button", { name: "Save" }).click();
    await posted;

    await page.getByLabel("Ask a question").fill("Will this accepted name be stripped?");
    posted = written(page);
    await page.getByRole("button", { name: "Ask" }).click();
    await posted;
    const row = page.locator(".qrow").filter({ hasText: "Will this accepted name be stripped?" });
    await expect(row.getByText("Visible first")).toBeVisible();

    await page.getByRole("button", { name: "Visible first" }).click();
    await page.getByLabel("Your display name").fill("Kupa dupa fuck");
    posted = written(page);
    await page.getByRole("button", { name: "Save" }).click();
    await posted;

    await expect(page.getByText("That name breaks the rules. Naming is unavailable for 24 hours.")).toBeVisible();
    await expect(page.getByRole("button", { name: "Unavailable" })).toBeDisabled();
    await expect(row.getByText("Visible first")).toHaveCount(0);

    await page.reload();
    await expect(page.getByText("Naming is unavailable because a name broke the rules.", { exact: false })).toBeVisible();
    await expect(page.getByText("You can add a name again in about 24 hours.", { exact: false })).toBeVisible();
    await expect(page.getByRole("button", { name: "Unavailable" })).toBeDisabled();
  });

  test("clears an accepted name while the deterministic classifier is unavailable", async ({ page }) => {
    await page.goto(ROOM);
    await page.getByRole("button", { name: /Guest/ }).click();
    await page.getByLabel("Your display name").fill("Clearable");
    let posted = written(page);
    await page.getByRole("button", { name: "Save" }).click();
    await posted;

    await page.getByRole("button", { name: "Clearable" }).click();
    await page.getByLabel("Your display name").fill("Provider network error");
    posted = written(page);
    await page.getByRole("button", { name: "Save" }).click();
    await posted;
    await expect(page.getByText("That name wasn’t accepted. Try another.")).toBeVisible();

    await page.getByLabel("Your display name").fill("");
    posted = written(page);
    await page.getByRole("button", { name: "Save" }).click();
    await posted;
    await expect(page.getByRole("button", { name: /Guest/ })).toBeVisible();
  });

  test("shows a code that is not a room as nothing at all", async ({ page }) => {
    await page.goto("/r/ZZZZZZ");
    await expect(page.getByText("This room isn’t open.")).toBeVisible();
  });

  /* The QR left this page on `2026-09-04`: somebody reading it has already
     joined the room they are standing in, so a code to join it again is
     furniture. It lives where it is scanned — the projector — and where it is
     handed out, on the host's console. */
  test("offers no QR, because whoever is reading it is already here", async ({ page }) => {
    await page.goto(ROOM);
    await expect(page.getByRole("button", { name: "Show QR" })).toHaveCount(0);
    await expect(page.locator(".qr__code")).toHaveCount(0);
  });
});

test.describe("a room the host has closed", () => {
  const CLOSED = () => `/r/${seed.closedCode}`;

  test("is still readable, and takes nothing", async ({ page }) => {
    await page.goto(CLOSED());

    // The questions are still there.
    await expect(page.getByText(seed.closedQuestion)).toBeVisible();

    // And nothing can be added to them.
    await expect(page.getByLabel("Ask a question")).toBeDisabled();
    await expect(page.getByRole("button", { name: "Ask" })).toBeDisabled();
    await expect(page.getByText("The host stopped taking questions", { exact: false })).toBeVisible();

    const vote = page
      .locator(".qrow")
      .filter({ hasText: seed.closedQuestion })
      .getByRole("button", { name: /upvote/i });
    await expect(vote).toBeDisabled();
  });

  test("says it is closed rather than pretending it never existed", async ({ page }) => {
    await page.goto(CLOSED());
    await expect(page.getByText("Closed", { exact: false }).first()).toBeVisible();
    await expect(page.getByText("This room isn’t open.")).toHaveCount(0);
  });
});

test.describe("the projector", () => {
  test("shows the top questions, the code and a QR, with nothing to touch", async ({ page }) => {
    await page.goto(`/r/${seed.code}/projector`);

    await expect(page.getByRole("heading", { name: "Cohort 12 — Week 3 Q&A" })).toBeVisible();
    await expect(page.getByText(seed.question)).toBeVisible();
    await expect(page.locator(".marquee--big")).toBeVisible();
    await expect(page.locator(".qr__code svg")).toBeVisible();

    // The join code is legible from the back row: the cells carry it, one
    // character each.
    await expect(page.locator(".marquee--big .marquee__cell")).toHaveCount(6);

    // Nothing on this screen is a control.
    expect(await page.locator(".projector button, .projector a").count()).toBe(0);
  });

  test("works for a closed room too, and says so", async ({ page }) => {
    await page.goto(`/r/${seed.closedCode}/projector`);
    await expect(page.getByText(seed.closedQuestion)).toBeVisible();
    // Call 2 (owner, `2026-11-07`): said first, at the wall's size, and the
    // code stops offering a join.
    await expect(page.getByText("This Q&A has ended", { exact: true })).toBeVisible();
    await expect(page.getByText("The questions stay readable at the address under the code.", { exact: true })).toBeVisible();
    await expect(page.locator(".qr")).toHaveCount(0);
    await expect(page.locator(".marquee--ended .marquee__cell")).toHaveCount(6);
    await expect(page.locator(".projector__url")).toBeVisible();
  });
});

// Round 11, finding 1: the console's closed-empty repair had not reached the
// two screens an audience actually sees. A real closed room with no questions,
// real app CSS and development Postgres — only the room is a fixture.
test("a closed room with nothing in it stops asking the audience and the wall for questions", async ({ page }) => {
  const [workspace] = await insert("workspaces", { kind: "organization", clerk_org_id: `org_e2e_empty_${randomUUID()}` });
  try {
    const code = `E${randomUUID().replaceAll("-", "").slice(0, 5).toUpperCase()}`;
    const [room] = await rpc("open_room", { p_workspace_id: workspace.id, p_code: code,
      p_name: "Nobody asked anything", p_moderated: false, p_participant_cap: 100, p_open_limit: 1 });
    // Round 15: the same control, live and then dead, measured rather than
    // named. Lowering the kit reset gave every enabled button its paint back
    // and this room's resting **Ask** with it — full amber, the brightest thing
    // on a screen whose own meta line invites people back to read, and a tap
    // does nothing. The cascade probe cannot see this: it compares a class on a
    // `<button>` against the same class on an `<a>`, and an anchor has no
    // disabled state, so every sample it takes is an enabled one. So assert the
    // claim — a control that cannot be pressed must not paint like one that can —
    // which holds whatever either token is later retuned to.
    const askPaint = (p: Page) => p.evaluate(() => {
      const button = document.querySelector<HTMLButtonElement>(".field__send");
      if (!button) return null;
      // One reading, one layout.
      const style = getComputedStyle(button);
      return { disabled: button.disabled, background: style.backgroundColor, cursor: style.cursor };
    });

    await page.goto(`/r/${code}`);
    const live = await askPaint(page);
    expect(live, "the open room's Ask control").not.toBeNull();
    expect(live!.disabled, "an open room's Ask can be pressed").toBe(false);

    await rpc("close_room", { p_room_id: room.id, p_recipient_hash: "e".repeat(64) });

    await page.goto(`/r/${code}`);
    const dead = await askPaint(page);
    expect(dead!.disabled, "a closed room's Ask cannot").toBe(true);
    expect(dead!.background, "and it must not paint like the live one").not.toBe(live!.background);
    expect(dead!.cursor, "nor keep the reset's pointer").toBe("not-allowed");

    await expect(page.getByText("The queue is empty.")).toBeVisible();
    await expect(page.getByText("This room is closed. Asking and voting are off.")).toBeVisible();
    await expect(page.getByText("Ask a question. The room votes", { exact: false })).toHaveCount(0);

    await page.goto(`/r/${code}/projector`);
    await expect(page.getByText("This Q&A has ended", { exact: true })).toBeVisible();
    await expect(page.locator(".projector__ended-lede")).toHaveText("The queue is empty.");
    await expect(page.getByText(WALL_EMPTY_TITLE)).toHaveCount(0);
  } finally { await remove("workspaces", `id=eq.${workspace.id}`); }
});

// Round 12, finding 1: the room above is *genuinely* empty, which is the one
// case where the old wording happened to be true. This is the case that made it
// false — a moderated room holding a question nobody approved. The audience page
// and the projector are both fed by `public_room_snapshot`, which does not send
// a stranger anyone else's pending question, so neither screen can tell this
// room from the empty one. Asserted here rather than as a render, because the
// claim is about what the *snapshot* withholds, and props made by hand would
// prove nothing about that.
test("a moderated room tells the audience only what it can know, open and closed", async ({ page }) => {
  const [workspace] = await insert("workspaces", { kind: "organization", clerk_org_id: `org_e2e_held_${randomUUID()}` });
  try {
    const code = `H${randomUUID().replaceAll("-", "").slice(0, 5).toUpperCase()}`;
    const [room] = await rpc("open_room", { p_workspace_id: workspace.id, p_code: code,
      p_name: "Held for a moderator", p_moderated: true, p_participant_cap: 100, p_open_limit: 1 });
    const [asker] = await rpc("join_room", { p_room_id: room.id, p_token_hash: randomUUID().replaceAll("-", "").repeat(2) });
    await rpc("ask_question", { p_room_id: room.id, p_participant_id: asker.id,
      p_body: "Waiting for a moderator who never came.", p_request_id: randomUUID() });
    // Open first. This is the state a moderated room spends the session in,
    // and it is the state the claim guard below was already being run against
    // on the wall, while the open wall's own wording — "No questions yet,
    // scan the code and ask the first one" — walked straight past it. A
    // stranger here reads a room holding one question and is told the queue
    // is empty, which is all this pair of screens can honestly say.
    await page.goto(`/r/${code}`);
    await expect(page.getByText("The queue is empty.")).toBeVisible();
    await expect(page.getByText("Waiting for a moderator who never came.")).toHaveCount(0);
    expect(await page.content(), "a held question is not an unasked one").not.toMatch(UNKNOWABLE_OF_A_FILTERED_FEED);

    await page.goto(`/r/${code}/projector`);
    await expect(page.getByText(WALL_EMPTY_TITLE)).toBeVisible();
    expect(await page.content(), "and the open wall promises nobody a first").not.toMatch(UNKNOWABLE_OF_A_FILTERED_FEED);

    // Hex: `close_emails.recipient_hash` is checked against `^[a-f0-9]{64}$`.
    await rpc("close_room", { p_room_id: room.id, p_recipient_hash: "d".repeat(64) });

    // The claim, not the phrase, and the same object the unit render asserts
    // against, so the two suites cannot drift: any wording that says the room's
    // history was empty — or that the next question would be its first — is
    // false on both screens, and the held question above is the proof.

    // A stranger's browser: not the asker, so not even their own waiting one.
    await page.goto(`/r/${code}`);
    await expect(page.getByText("The queue is empty.")).toBeVisible();
    await expect(page.getByText("Waiting for a moderator who never came.")).toHaveCount(0);
    expect(await page.content(), "a held question is not an unasked one, closed either").not.toMatch(UNKNOWABLE_OF_A_FILTERED_FEED);

    await page.goto(`/r/${code}/projector`);
    await expect(page.getByText("This Q&A has ended", { exact: true })).toBeVisible();
    await expect(page.locator(".projector__ended-lede")).toHaveText("The queue is empty.");
    await expect(page.getByText("Waiting for a moderator who never came.")).toHaveCount(0);
    expect(await page.content(), "and the closed wall must not say it either").not.toMatch(UNKNOWABLE_OF_A_FILTERED_FEED);

    // Round 13, and the reason the body no longer promises permanence: closing
    // does not freeze the public list. `RoomModeration` is mounted on a closed
    // console and `set_room_moderation` does not look at room status, so the
    // host can publish every waiting question after the audience was told the
    // queue was finished. Demonstrated rather than asserted as wording, because
    // the wording is only false *because* this sequence works — a regex over
    // finality phrases would go stale the first time someone rephrased it, and
    // the previous version of this screen was pinned by exactly such a phrase.
    const [state] = await rpc("room_moderation_state", { p_room_id: room.id });
    await rpc("set_room_moderation", { p_room_id: room.id, p_moderated: false,
      p_pending_token: (state as { pendingToken: string }).pendingToken });

    await page.goto(`/r/${code}`);
    await expect(page.getByText("Waiting for a moderator who never came.")).toBeVisible();
    await expect(page.getByText("The queue is empty.")).toHaveCount(0);
  } finally { await remove("workspaces", `id=eq.${workspace.id}`); }
});

test.describe("what a phone can actually read", () => {
  // Found by looking at a 390px capture, which is the only way it could be:
  // the counter's text node is `0/300` at every width, so a DOM assertion sees
  // a correct limit while the rendered box shows `0/30` with a lone `0` under
  // it. Claims about layout need geometry.
  test("never breaks the character limit across two lines", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(ROOM);

    const count = page.locator(".field__count").last();
    await expect(count).toHaveText(/^0\/300$/);

    // One rect per line box: two means the number was split. Read in a single
    // evaluate, and with the field's own box, so a mid-layout measurement
    // cannot report a wrap that never rendered.
    const measured = await count.evaluate(el => {
      const meta = el.closest(".field__meta")!;
      return {
        lines: el.getClientRects().length,
        withinRow: el.getBoundingClientRect().right <= meta.getBoundingClientRect().right + 0.5,
      };
    });
    expect(measured, "0/300 must render as one unbroken token inside its row").toEqual({ lines: 1, withinRow: true });

    // And it holds at the length that actually matters — a full question, when
    // the counter is widest and the note beside it has least room.
    await page.getByRole("textbox", { name: "Ask a question" }).fill("x".repeat(300));
    await expect(count).toHaveText(/^300\/300$/);
    expect(await count.evaluate(el => el.getClientRects().length)).toBe(1);
  });

  // The wall is the one surface whose audience cannot click, so the address on
  // it has to survive being *typed*. `.projector__foot` uppercases its label
  // phrases and the URL was inheriting it: the back row read
  // `LOCALHOST:3101/R/<CODE>`, and this app answers 404 to a capitalised path.
  // Asserted by fetching what the screen actually renders rather than what the
  // markup holds — `innerText` applies `text-transform`, `textContent` does not,
  // which is exactly the gap that let this ship.
  test("shows an address on the wall that resolves when typed", async ({ page }) => {
    await page.goto(`${ROOM}/projector`);
    const shown = (await page.locator(".projector__url").innerText()).trim();
    expect(shown).toContain(`/r/${seed.code}`);

    const typed = await page.request.get(`http://${shown}`);
    expect(typed.status(), `a person typing ${shown} must reach the room`).toBe(200);
  });
});
