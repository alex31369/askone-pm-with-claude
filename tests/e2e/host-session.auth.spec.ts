import { openNewRoom, expandRoomSettings, chooseModeration } from "./support/host-disclosures";
import { devices, expect, test, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { readAuthSeed, seedSecondOpenRoom, signInAsHost } from "./support/host";
import { expectDialogGeometry, expectOverlay, measureOverlay } from "./support/overlay";

/* One session, from sign-in to close and back, with both halves of the product
   in the room at the same time: the host on a desktop, three people on phones,
   nobody but the host with an account.
 *
 * Serial on purpose. These are not eight independent tests — they are the eight
 * things that happen in a session, in order, and each one stands on the state
 * the last one left. A room, once opened, is the room the rest of the run uses:
 * Free is one open room at a time, so there is no version
 * of this journey that opens a fresh room per assertion. */

test.describe.configure({ mode: "serial" });

const seed = readAuthSeed();

const ROOM = "Cohort 12 — Week 3 Q&A";
const ROADMAP = "How do you keep a roadmap useful when leadership re-prioritises it?";
const HIRING = "What do you look for in a first PM hire?";
const AFTER_REOPEN = "Can I still ask now that you have reopened it?";
const ROOM_NOTE = "Bring your roadmap questions — we will get to as many as time allows.";
const ANSWER = "Re-cut the roadmap every quarter, and keep one slot empty for whatever leadership brings.";

let hostContext: BrowserContext;
let host: Page;
let projector: Page;
const phones: BrowserContext[] = [];

/** The room this run opened. Read by every step after the second. */
let code = "";

/** A Server Action's own POST. A vote and a question are optimistic on screen,
 *  so a test that reloads on the optimistic state cancels the write it was
 *  about to check — wait for the server, not for the pixels. */
function written(page: Page, path: string) {
  return page.waitForResponse((r) => r.request().method() === "POST" && r.url().includes(path) && (!path.startsWith("/r/") || r.url().endsWith("/participate")));
}

/** Clerk refusing a Server Action it should have allowed, made to say its name.
 *
 *  A development instance answered one `openRoom` POST with `200` and
 *  `x-clerk-auth-status: signed-out` (`reason: dev-browser-missing`) three
 *  seconds after sign-in — carrying the same `__clerk_db_jwt` and `__session`
 *  cookies it accepted on the request 140 ms later, and 200 ms after one it had
 *  already accepted. `currentWorkspace()` was null, so the action's
 *  `redirect("/sign-in")` ran, `<SignIn/>` bounced the page straight back, and
 *  `OpenRoomForm` cleared its fields the way it does on success. The run failed
 *  fifty lines further on, on a room that was never created, with nothing on the
 *  screen and nothing in the server log to say why (`2026-09-17`, gate run 2).
 *
 *  This does not prevent it. The decision is taken inside Clerk's middleware and
 *  the harness holds no lever on it — the value here is that the next occurrence
 *  is named in one line instead of re-derived from a trace. Recorded from the
 *  listener and thrown in `afterEach`, never from the handler itself: `written()`
 *  builds its promise before the click and awaits it after, so a rejection in
 *  that gap is an unhandled rejection rather than a failed test.
 *
 *  Sign-in's own POST is excluded because it is *correctly* signed out — it is
 *  the request that ends the signed-out state. */
let refused: string | null = null;

function reportRefusals(page: Page) {
  page.on("response", (response) => {
    if (refused || response.request().method() !== "POST") return;
    if (response.headers()["x-clerk-auth-status"] !== "signed-out") return;
    if (new URL(response.url()).pathname.startsWith("/sign-in")) return;
    refused = `${response.url()} (${response.headers()["x-clerk-auth-reason"] ?? "no reason given"})`;
  });
}

/** Somebody in the audience: their own browser, their own phone, no account and
 *  no cookie of anyone else's. */
async function phone(browser: Browser): Promise<Page> {
  const context = await browser.newContext({ ...devices["Pixel 7"] });
  phones.push(context);
  const page = await context.newPage();
  await page.goto(`/r/${code}`);
  return page;
}

/** One question's row on a phone. */
function row(page: Page, text: string) {
  return page.locator(".qrow").filter({ hasText: text });
}

function voteOn(page: Page, text: string) {
  return row(page, text).getByRole("button", { name: /upvote/i });
}

async function openAnswered(page: Page, count = 1) {
  const answered = page.getByRole("link", { name: `Answered (${count})`, exact: true });
  await expect(answered).toBeVisible();
  await answered.click();
  await expect(answered).toHaveAttribute("aria-current", "page");
}

/** Whether the room this run opens holds questions back. It is a per-room
 *  choice the host makes in the open-room form, ticked by default
 *  — so the spec reads it from the seed rather than assuming,
 *  and the assertion that the box really is ticked is in the opening step. */
const moderated = seed.moderated;

/** Let a waiting question through, from the host's own room screen. In an
 *  unmoderated room there is nothing to approve and this does nothing. */
async function approve(page: Page, text: string): Promise<void> {
  if (!moderated) return;
  await page.goto(`/rooms/${code}`);
  const approved = written(page, `/rooms/${code}`);
  await row(page, text).getByRole("button", { name: "Approve" }).click();
  await approved;
}

test.beforeAll(async ({ browser }) => {
  hostContext = await browser.newContext();
  host = await hostContext.newPage();
  reportRefusals(host);
});

test.afterEach(() => {
  if (!refused) return;
  const seen = refused;
  refused = null;
  throw new Error(
    `Clerk answered a Server Action signed out: ${seen}. The action never ran, so nothing this ` +
      `test expected it to write was written — whatever else failed here, that is the cause.`,
  );
});

test.afterAll(async () => {
  await Promise.all(phones.map((c) => c.close()));
  await hostContext?.close();
});

test("the host signs in with the code Clerk sends, and sees their own rooms", async () => {
  await signInAsHost(host, seed.hostA.email);

  await expect(host).toHaveURL(/\/rooms$/);
  await expect(host.locator(".page__title")).toHaveText("Rooms");
  await expect(host.getByText("No rooms live.")).toBeVisible();

  // Their own workspace's rooms, and the fixture proves the list is theirs:
  // a room seeded into this host's workspace is here, before they open one.
  await expect(host.getByText(seed.otherRoomName)).toBeVisible();
});

test("opens a room, and the join code lights up", async () => {
  // Moderation is a per-room choice, three-valued since K2, and AI is the
  // default since `2026-09-21`. The rest of this journey depends on new
  // questions waiting for a *person*, so it picks that deliberately rather than
  // inheriting whatever the form offers — and `chooseModeration` asserts the
  // default in passing, which is where a change to it will be noticed.
  const form = await openNewRoom(host);
  await chooseModeration(form, "Human moderation");

  await host.getByLabel("Room name").fill(ROOM);
  const opened = written(host, "/rooms");
  await host.locator("#open-room").getByRole("button", { name: "Open now", exact: true }).click();
  await opened;

  const liveRow = host.locator(".table__row").filter({ hasText: ROOM });
  await expect(liveRow).toBeVisible();
  code = (await liveRow.locator(".table__code").innerText()).trim();
  expect(code).toMatch(/^[A-Z0-9]{6}$/);
  await expect(host.locator(".marquee")).toHaveCount(0);
  await expect(host.locator(".qr")).toHaveCount(0);
  await liveRow.locator(".table__link").click();
  await expect(host.getByText("Live", { exact: true })).toBeVisible();

  // The link under the code is the link a person can type.
  await expect(host.getByRole("link", { name: new RegExp(`/r/${code}$`) })).toBeVisible();

  // A tablet keeps the four live counters as a legible 2 × 2 console. They
  // must stay inside their pane rather than compressing into overlapping text.
  await host.setViewportSize({ width: 1200, height: 650 });
  const meterGeometry = await host.locator(".meters").evaluate((meters) => {
    const pane = meters.getBoundingClientRect();
    const cells = [...meters.querySelectorAll(".meter")].map((meter) => {
      const box = meter.getBoundingClientRect();
      return { left: box.left, top: box.top, right: box.right };
    });
    return { paneRight: pane.right, cells };
  });
  expect(new Set(meterGeometry.cells.map((cell) => Math.round(cell.left))).size).toBe(4);
  expect(new Set(meterGeometry.cells.map((cell) => Math.round(cell.top))).size).toBe(1);
  expect(Math.max(...meterGeometry.cells.map((cell) => cell.right))).toBeLessThanOrEqual(
    meterGeometry.paneRight + 1,
  );

  // At a short viewport the console scrolls, and its final explanatory line
  // still has breathing room below it.
  await host.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  const bottomGap = await host.locator(".page").evaluate((page) => {
    const last = page.lastElementChild!;
    return page.getBoundingClientRect().bottom - last.getBoundingClientRect().bottom;
  });
  expect(bottomGap).toBeGreaterThanOrEqual(24);
  await host.setViewportSize({ width: 1280, height: 720 });
});

test("adds a description from the console's edit icon, and it survives a reload", async () => {
  await expandRoomSettings(host);
  await expect(host.getByText("No description yet.")).toBeVisible();

  await host.getByRole("button", { name: "Add a description" }).click();
  // Exact: the editor's form is "Edit room description" and getByLabel matches
  // substrings, so a loose name now resolves to the field and its wrapper.
  const textarea = host.getByLabel("Room description", { exact: true });
  await textarea.fill(ROOM_NOTE);

  // The shared inline name editor also has Save when open. This is the
  // description's save, regardless of another field's current editing state.
  const description = host.locator(".room-description");
  const saved = written(host, "/rooms");
  await description.getByRole("button", { name: "Save", exact: true }).click();
  await saved;

  await expect(host.getByText(ROOM_NOTE)).toBeVisible();
  await expect(host.getByText("No description yet.")).toHaveCount(0);

  // A server write, not local state — it is still there after a fresh load.
  await host.reload();
  await expandRoomSettings(host);
  await expect(host.getByText(ROOM_NOTE)).toBeVisible();

  // And it can be changed again, from the same icon, now labelled "Edit".
  await host.getByRole("button", { name: "Edit description" }).click();
  await expect(host.getByLabel("Room description", { exact: true })).toHaveValue(ROOM_NOTE);
  await description.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(host.getByText(ROOM_NOTE)).toBeVisible();
});

test("cannot open a second one — Free is one room at a time", async () => {
  await host.goto("/rooms");
  await openNewRoom(host);
  const open = host.locator("#open-room").getByRole("button", { name: "Open now", exact: true });
  await expect(open).toBeDisabled();
  // The reason is beside the refused control and names it (design review
  // `2026-11-06`), and the action that still works is the primary.
  await expect(open).toHaveAccessibleDescription(/Close the open room first/);
  const save = host.locator("#open-room").getByRole("button", { name: "Save as upcoming", exact: true });
  await expect(save).toBeEnabled();
  await expect(save).toHaveClass(/btn--primary/);
});

test("two people join from their phones, with no account, and ask", async ({ browser }) => {
  const alice = await phone(browser);
  const bob = await phone(browser);

  await expect(alice.getByText(ROOM)).toBeVisible();
  // Nothing asked them to sign in, and nothing offered to.
  await expect(alice.getByRole("button", { name: /sign in/i })).toHaveCount(0);
  await expect(alice.getByText("The queue is empty.")).toBeVisible();

  await alice.getByLabel("Ask a question").fill(ROADMAP);
  const asked = written(alice, `/r/${code}`);
  await alice.getByLabel("Ask a question").press("Enter");
  await asked;
  // Whatever the room does with it next, the asker keeps sight of their own
  // question and the upvote it was asked with.
  await expect(row(alice, ROADMAP)).toBeVisible();
  await expect(row(alice, ROADMAP).getByText("you asked this")).toBeVisible();
  await expect(voteOn(alice, ROADMAP)).toHaveText("1");
  await expect(voteOn(alice, ROADMAP)).toHaveAttribute("aria-pressed", "true");

  await bob.getByLabel("Ask a question").fill(HIRING);
  const second = written(bob, `/r/${code}`);
  await bob.getByRole("button", { name: "Ask" }).click();
  await second;

  await bob.reload();
  await expect(row(bob, HIRING)).toBeVisible();

  if (moderated) {
    // Held "before they appear to other participants". Alice
    // still sees hers, marked as waiting; Bob sees no trace of it.
    await alice.reload();
    await expect(row(alice, ROADMAP).getByText("Waiting for the host")).toBeVisible();
    await expect(row(alice, ROADMAP).getByText("only you can see it")).toBeVisible();
    await expect(row(bob, ROADMAP)).toHaveCount(0);
    // Nor is it counted as a question anyone can see.
    await expect(bob.locator(".strip__stat").filter({ hasText: "Questions" })).toContainText("0");
  } else {
    // Each of them sees the other's question, because the queue is the room's.
    await expect(row(bob, ROADMAP)).toBeVisible();
  }
});

test("what is waiting reaches the room only once the host approves it", async () => {
  test.skip(!moderated, "this run opened a room that does not hold questions");
  const [alice, bob] = phones.map((c) => c.pages()[0]);

  await host.goto(`/rooms/${code}`);
  // The host's own screen is where the queue is visible, and it says how much
  // of it is waiting.
  await expect(host.getByText("2 waiting")).toBeVisible();
  await expect(host.getByText(ROADMAP)).toBeVisible();
  await expect(host.getByText(HIRING)).toBeVisible();

  await approve(host, ROADMAP);
  await approve(host, HIRING);

  await expect(host.getByText("Moderated", { exact: true })).toBeVisible();

  // Now the queue is the room's, and both phones have the same one.
  await bob.reload();
  await expect(row(bob, ROADMAP)).toBeVisible();
  await expect(row(bob, HIRING)).toBeVisible();

  await alice.reload();
  await expect(row(alice, ROADMAP).getByText("Waiting for the host")).toHaveCount(0);
  await expect(row(alice, HIRING)).toBeVisible();
});

test("the room toggles votes per phone, and the ranking follows", async ({ browser }) => {
  const [alice, bob] = phones.map((c) => c.pages()[0]);
  const carol = await phone(browser);

  const bobVote = written(bob, `/r/${code}`);
  await voteOn(bob, ROADMAP).click();
  await bobVote;

  const carolVote = written(carol, `/r/${code}`);
  await voteOn(carol, ROADMAP).click();
  await carolVote;

  const carolSecond = written(carol, `/r/${code}`);
  await voteOn(carol, HIRING).click();
  await carolSecond;

  // The vote remains a control and can be reversed. Take it off, put it back,
  // then prove that final state survives a reload.
  const removed = written(carol, `/r/${code}`);
  await voteOn(carol, ROADMAP).click();
  await expect(voteOn(carol, ROADMAP)).toHaveText("2");
  await removed;

  const restored = written(carol, `/r/${code}`);
  await voteOn(carol, ROADMAP).click();
  await expect(voteOn(carol, ROADMAP)).toHaveText("3");
  await restored;

  await carol.reload();
  await expect(voteOn(carol, ROADMAP)).toBeEnabled();
  await expect(voteOn(carol, ROADMAP)).toHaveAttribute("aria-pressed", "true");
  await expect(voteOn(carol, ROADMAP)).toHaveText("3");

  await alice.reload();
  await expect(voteOn(alice, ROADMAP)).toHaveText("3");
  await expect(voteOn(alice, HIRING)).toHaveText("2");

  // Top puts the room's choice first.
  await alice.getByRole("tab", { name: "Top", exact: true }).click();
  await expect(alice.getByRole("tab", { name: "Top", exact: true })).toHaveAttribute("aria-selected", "true");
  await expect(alice.locator(".qrow").first()).toContainText(ROADMAP);
});

test("the projector shows what the room ranked, with nothing to touch", async () => {
  projector = await hostContext.newPage();
  await projector.goto(`/r/${code}/projector`);

  await expect(projector.getByRole("heading", { name: ROOM })).toBeVisible();
  await expect(projector.locator(".projector__q").first()).toContainText(ROADMAP);
  await expect(projector.locator(".projector__q").first().locator(".projector__votes")).toHaveText("3");
  await expect(projector.locator(".projector__q").nth(1)).toContainText(HIRING);

  // The join code, legible from the back row: one cell per character.
  await expect(projector.locator(".marquee--big .marquee__cell")).toHaveCount(6);
  await expect(projector.locator(".qr__code svg")).toBeVisible();

  // Three phones in the room, two questions on the wall.
  await expect(projector.locator(".meter").filter({ hasText: "Active (5m)" })).toContainText("3");
  await expect(projector.locator(".meter").filter({ hasText: "Questions" })).toContainText("2");

  // Nothing on this screen is a control.
  expect(await projector.locator(".projector button, .projector a").count()).toBe(0);
});

test("the host's own room screen shows the same queue, and the counters", async () => {
  await host.goto(`/rooms/${code}`);

  await expect(host.locator(".page__title")).toHaveText(ROOM);
  // Exact: the Close room dialog's title ("Stop taking questions?") stays
  // mounted behind the console and would match this substring too.
  await expect(host.getByText("Taking questions", { exact: true })).toBeVisible();
  await expect(host.getByText(ROADMAP)).toBeVisible();
  await expect(host.getByText(HIRING)).toBeVisible();

  await expect(host.locator(".meter").filter({ hasText: "Questions" })).toContainText("2");
  await expect(host.locator(".meter").filter({ hasText: "Joined" })).toContainText("3");

  // The host reads the room; they do not vote in it, so the count is text, not a
  // disabled button (call 4, owner `2026-11-07`).
  await expect(host.locator(".vote--count").filter({ hasText: /^3 votes$/ })).toHaveCount(1);
  await expect(host.locator("button.vote")).toHaveCount(0);

  // The vote and the row's `…` share a column and never touch. A one-line
  // question's row is shorter than the two stacked, and the grid packed them
  // edge to edge until `2026-09-25` (the owner's screenshot). They sit at least
  // the action row's own gap apart; every rect is read in one layout.
  await expect.poll(() => host.evaluate(() => {
    const rows = [...document.querySelectorAll(".qrow")]
      .filter(row => row.querySelector(":scope > .vote") && row.querySelector(":scope > .more"));
    if (rows.length < 2) return [`expected both questions to carry a vote and a …, found ${rows.length}`];
    return rows.flatMap(row => {
      const vote = row.querySelector(":scope > .vote")!.getBoundingClientRect();
      const more = row.querySelector(":scope > .more")!.getBoundingClientRect();
      const actions = row.querySelector(".qrow__actions");
      const gap = actions ? parseFloat(getComputedStyle(actions).columnGap) : NaN;
      if (!(gap > 0)) return ["the action row has no gap to compare with"];
      const apart = more.top - vote.bottom;
      return apart >= gap - 0.5 ? [] : [`vote and … are ${apart.toFixed(1)}px apart; the action row's gap is ${gap}px`];
    });
  }), { message: "the vote and the … never touch" }).toEqual([]);
});

/* The host comment, driven the way a host drives it. The SQL is pinned by
 *  `tests/integration/question-answers.test.ts` and the permission gating by
 *  `tests/unit/question-answers.test.ts`, which render the markup statically —
 *  so what neither can say is whether the control is *wired*: whether the
 *  labelled action opens the field, whether Save reaches the action, and whether the
 *  text then arrives on the two surfaces with an audience in front of them.
 *
 *  It is here rather than in `tests/visual/capture.spec.ts`, which held the
 *  feature's only browser coverage, because that suite is outside the gate and
 *  is no longer a release step (owner decision `2026-09-19`).
 *  A feature whose only browser test never runs is a feature that can stop
 *  working with every gate still green — which is exactly how this stage
 *  shipped a word-cloud assertion that could never have matched. */
test("the host comments without changing status, then marks answered and back without losing it", async () => {
  await host.goto(`/rooms/${code}`);
  const openRoadmap = row(host, ROADMAP);
  const commentButton = openRoadmap.getByRole("button", { name: "Comment", exact: true });
  await commentButton.click();
  await expect(openRoadmap.locator(".qrow__actions")).toHaveCount(0);
  await openRoadmap.getByLabel("Comment for the room").press("Escape");
  await expect(commentButton).toBeFocused();
  await commentButton.click();

  const form = openRoadmap.locator("form[aria-label='Edit comment']");
  await form.getByLabel("Comment for the room").fill(ANSWER);
  await expect(form.getByRole("button", { name: "Save comment" })).toBeVisible();
  const saved = written(host, `/rooms/${code}`);
  await form.getByLabel("Comment for the room").press("Control+Enter");
  await saved;

  // Save comment leaves this approved row in the Moderate queue. The control
  // changes its label, but status, rank and the separate Mark answered action
  // are untouched.
  const commented = row(host, ROADMAP);
  await expect(commented).toBeVisible();
  await expect(commented).not.toHaveClass(/qrow--answered/);
  await expect(commented.locator(".qrow__comment-text")).toHaveText(ANSWER);
  await expect(commented.getByRole("button", { name: "Edit comment" })).toBeVisible();

  // An open comment reaches the phone's Live tab and the wall before the host
  // says the question is answered.
  const alice = await phones[0].newPage();
  await alice.goto(`/r/${code}`);
  await expect(row(alice, ROADMAP).locator(".qrow__comment-text")).toHaveText(ANSWER);
  await expect(row(alice, ROADMAP).getByText("From the host")).toBeVisible();
  await projector.reload();
  await expect(projector.locator(".projector__comment--open")).toContainText(ANSWER);

  const marked = written(host, `/rooms/${code}`);
  await commented.getByRole("button", { name: "Mark answered" }).click();
  await marked;
  await expect(row(host, ROADMAP)).toHaveCount(0);
  await host.getByRole("link", { name: /^Answered \(1\)$/ }).click();
  await expect(host).toHaveURL(new RegExp(`/rooms/${code}\\?.*view=answered`));
  const answeredHistory = row(host, ROADMAP);
  await expect(answeredHistory.locator(".qrow__comment-text")).toHaveText(ANSWER);
  await expect(answeredHistory).toHaveClass(/qrow--answered/);
  await expect(answeredHistory.getByRole("button", { name: "Edit comment" })).toBeVisible();

  const unmarked = written(host, `/rooms/${code}`);
  await answeredHistory.getByRole("button", { name: "Mark unanswered" }).click();
  await unmarked;
  await host.getByRole("link", { name: "Moderate", exact: true }).click();
  const returned = row(host, ROADMAP);
  await expect(returned.locator(".qrow__comment-text")).toHaveText(ANSWER);
  await expect(returned).not.toHaveClass(/qrow--answered/);

  await alice.reload();
  await expect(row(alice, ROADMAP).locator(".qrow__comment-text")).toHaveText(ANSWER);
  await projector.reload();
  await expect(projector.locator(".projector__comment--open")).toContainText(ANSWER);

  // Restore the answered state for every later serial step in this file.
  const answeredAgain = written(host, `/rooms/${code}`);
  await returned.getByRole("button", { name: "Mark answered" }).click();
  await answeredAgain;
  await host.getByRole("link", { name: /^Answered \(1\)$/ }).click();
  await expect(row(host, ROADMAP).locator(".qrow__comment-text")).toHaveText(ANSWER);

  await alice.reload();
  await openAnswered(alice);
  await expect(row(alice, ROADMAP).locator(".qrow__comment-text")).toHaveText(ANSWER);
  await alice.close();
});

test("closing asks first, and Cancel leaves the room on air", async () => {
  // Red, and set apart from the room's other actions behind a hairline (2026-10-06).
  await expect(host.locator(".room-actions__close").getByRole("button", { name: "Close room" })).toHaveClass(/btn--danger/);
  await host.getByRole("button", { name: "Close room" }).click();
  await expect(host.getByText("Stop taking questions?")).toBeVisible();

  await host.getByRole("button", { name: "Cancel" }).click();
  await expect(host.getByText("Stop taking questions?")).not.toBeVisible();
  await expect(host.getByText("Live", { exact: true })).toBeVisible();
});

test("closing stops participation, and takes nothing away", async () => {
  await host.getByRole("button", { name: "Close room" }).click();
  const closed = written(host, `/rooms/${code}`);
  // Destructive, never the amber primary, and named for the action
  // (owner, 2026-10-06); Cancel beside it stays ghost.
  const dialog = host.getByRole("dialog", { name: "Close room", exact: true });
  await expect(dialog.getByRole("button", { name: "Close room", exact: true })).toHaveClass(/btn--danger/);
  await expect(dialog.getByRole("button", { name: "Cancel", exact: true })).toHaveClass(/btn--ghost/);
  await dialog.getByRole("button", { name: "Close room", exact: true }).click();
  await closed;

  await expect(host.getByText("Not taking questions")).toBeVisible();
  await expect(host.getByText("Closed", { exact: false }).first()).toBeVisible();
  // The questions are still the host's to read.
  await expect(host.getByText(ROADMAP)).toBeVisible();

  const [alice] = phones.map((c) => c.pages()[0]);
  await alice.reload();
  await expect(row(alice, HIRING)).toBeVisible();
  await expect(alice.getByLabel("Ask a question")).toBeDisabled();
  await expect(alice.getByRole("button", { name: "Ask" })).toBeDisabled();
  await expect(alice.getByText("The host stopped taking questions", { exact: false })).toBeVisible();
  await expect(voteOn(alice, HIRING)).toBeDisabled();
  await openAnswered(alice);
  await expect(row(alice, ROADMAP).locator(".qrow__comment-text")).toHaveText(ANSWER);
  // A closed room is not live, so its tab stops saying so (call 2).
  await expect(alice.getByRole("link", { name: "Live", exact: true })).toHaveCount(0);
  const live = alice.getByRole("link", { name: "Questions", exact: true });
  await live.click();
  await expect(live).toHaveAttribute("aria-current", "page");

  await projector.reload();
  await expect(projector.getByText(ROADMAP)).toBeVisible();
  await expect(projector.getByText("This Q&A has ended", { exact: true })).toBeVisible();
  await expect(projector.locator(".qr")).toHaveCount(0);

  // And it is where a closed room belongs on the host's list, not gone from it.
  await host.goto("/rooms");
  await expect(host.getByText("No rooms live.")).toBeVisible();
  await expect(host.locator(".table__row").filter({ hasText: code })).toBeVisible();
});

test("reopening puts the room back on air, with everything still in it", async () => {
  await host.goto(`/rooms/${code}`);
  const reopened = written(host, `/rooms/${code}`);
  await host.getByRole("button", { name: "Reopen for participants" }).click();
  await reopened;

  // Exact: the Close room dialog's title ("Stop taking questions?") stays
  // mounted behind the console and would match this substring too.
  await expect(host.getByText("Taking questions", { exact: true })).toBeVisible();
  await expect(row(host, ROADMAP)).toHaveCount(0);
  const answeredTab = host.getByRole("link", { name: "Answered (1)", exact: true });
  await expect(answeredTab).toBeVisible();
  await answeredTab.click();
  await expect(host).toHaveURL(new RegExp(`/rooms/${code}\\?.*view=answered`));
  const reopenedRoadmap = row(host, ROADMAP);
  await expect(reopenedRoadmap).toBeVisible();
  await expect(reopenedRoadmap.getByRole("button", { name: "Mark unanswered" })).toBeVisible();

  const moderateTab = host.getByRole("link", { name: "Moderate", exact: true });
  await moderateTab.click();
  await expect(moderateTab).toHaveAttribute("aria-current", "page");

  const [alice] = phones.map((c) => c.pages()[0]);
  await alice.reload();
  await alice.getByLabel("Ask a question").fill(AFTER_REOPEN);
  const asked = written(alice, `/r/${code}`);
  await alice.getByRole("button", { name: "Ask" }).click();
  await asked;

  await expect(row(alice, AFTER_REOPEN)).toBeVisible();
  await host.reload();
  await expect(host.getByText(AFTER_REOPEN)).toBeVisible();
});

/* ── the moderator's half of the same room ──────────────────────────────── */

/* A second member of the same organization, with `org:moderator` rather than
   the administrator's role. They work the same queue the host does and hold
   none of the controls that open or close it.

   They join the room the journey above has already built, rather than seeding
   one of their own: the workspace is allowed one open room, and a second one
   inserted behind the app's back would make the limit spec depend on which
   file ran first. */

const OFF_TOPIC = "Where do you get your shirts?";
const TO_BAN = "I will keep asking until you answer me.";

let moderatorContext: BrowserContext;
let moderator: Page;

test("a moderator signs in and sees the organization's rooms", async ({ browser }) => {
  test.skip(!seed.moderator.orgId, "the Clerk instance has no org:moderator role");

  moderatorContext = await browser.newContext();
  moderator = await moderatorContext.newPage();
  await signInAsHost(moderator, seed.moderator.email);

  // The same workspace, seen by somebody who did not open anything in it.
  await expect(moderator.locator(".page__title")).toHaveText("Rooms");
  await expect(moderator.getByRole("link", { name: ROOM })).toBeVisible();
  await expect(moderator.getByText(seed.otherRoomName)).toBeVisible();
  await expect(moderator.getByText("Moderator")).toBeVisible();
});

test("a moderator is given no control that opens or closes a room", async () => {
  test.skip(!seed.moderator.orgId, "the Clerk instance has no org:moderator role");

  // Not disabled — absent. A moderator does not hold `room:manage` at all, and
  // the screen says so by not offering it.
  await expect(moderator.getByRole("button", { name: "Open now", exact: true })).toHaveCount(0);
  await expect(moderator.getByLabel("Room name")).toHaveCount(0);
  await expect(moderator.getByRole("button", { name: "Save as upcoming", exact: true })).toHaveCount(0);
  await expect(moderator.getByRole("button", { name: "Settings", exact: true })).toHaveCount(0);

  const roomRow = moderator.locator(".table__row").filter({ hasText: ROOM });
  await roomRow.getByRole("button", { name: "More actions" }).click();
  await expect(roomRow.getByRole("link", { name: "Open projector" })).toBeVisible();
  await expect(roomRow.getByRole("link", { name: "Export Q&A" })).toHaveCount(0);
  await expect(roomRow.getByRole("button", { name: "Close room" })).toHaveCount(0);
  await moderator.goto(`/rooms/${code}`);

  // The description the host wrote is theirs to read, not theirs to change —
  // same rule, same console. H1 keeps it inside Room settings, collapsed at
  // rest for both roles, so reading it means opening the disclosure first.
  await expect(moderator.getByText(ROOM_NOTE)).toBeHidden();
  await expandRoomSettings(moderator);
  await expect(moderator.getByText(ROOM_NOTE)).toBeVisible();
  await expect(moderator.getByRole("button", { name: "Edit description" })).toHaveCount(0);
  await expect(moderator.getByRole("button", { name: "Add a description" })).toHaveCount(0);

  await expect(moderator.getByRole("button", { name: "Close room" })).toHaveCount(0);
  await expect(row(moderator, ROADMAP)).toHaveCount(0);
  const answeredTab = moderator.getByRole("link", { name: "Answered (1)", exact: true });
  await answeredTab.click();
  const answeredRoadmap = row(moderator, ROADMAP);
  await expect(answeredRoadmap).toBeVisible();
  await expect(answeredRoadmap.getByRole("button", { name: "Mark unanswered" })).toBeVisible();
});

/* The controls shipped broken and no assertion could see it: `MonoAction`'s
   `icon` modifier is a fixed 44px square, the three decisions were built with
   it *and* a visible word, and every label printed straight across the button
   beside it — "APPROVREJECT BAN" on a real screen while every `toBeVisible()`
   stayed green (`2026-09-04`). A label that overflows its control is geometry,
   so this is geometry. */
test("the moderator's decisions are readable controls, not overlapping labels", async () => {
  test.skip(!seed.moderator.orgId, "the Clerk instance has no org:moderator role");

  await moderator.goto(`/rooms/${code}`);
  const actions = moderator.locator(".qrow__actions").first();
  await expect(actions.getByRole("button", { name: "Approve" })).toBeVisible();

  // Every decision on the row, whatever tier it wears: Approve became the
  // row's small primary (`.btn`) on `2026-11-07` (call 4), Reject stays a
  // labelled `.mono-action`, and both must still fit and not overlap.
  await expect(actions.getByRole("button", { name: "Approve" })).toHaveClass(/btn--primary/);
  const boxes = await actions.locator(".mono-action, .btn").evaluateAll((els) =>
    els.map((el) => {
      const r = el.getBoundingClientRect();
      return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, w: r.width, h: r.height,
               scroll: el.scrollWidth, client: el.clientWidth };
    }),
  );
  expect(boxes.length).toBeGreaterThanOrEqual(2);

  for (const b of boxes) {
    // The label fits inside its own control rather than printing past it.
    expect(b.scroll, "label overflows its button").toBeLessThanOrEqual(b.client + 1);
    // And a thumb can still hit it.
    expect(b.h).toBeGreaterThanOrEqual(44);
  }

  // No two controls on the same line overlap.
  const sorted = [...boxes].sort((a, b) => a.left - b.left);
  for (let i = 1; i < sorted.length; i += 1) {
    const prev = sorted[i - 1];
    const here = sorted[i];
    const sameLine = here.top < prev.bottom && here.bottom > prev.top;
    if (sameLine) expect(here.left, "controls overlap").toBeGreaterThanOrEqual(prev.right - 1);
  }
});

/* Ban used to be one more button in the row, a thumb's width from Mark
   answered, and it fired on the tap — for a decision that reaches every room
   the workspace owns (`2026-09-16`). Now it is behind the
   row's `…` and asks first. The menu floats over the row and confirmation opens
   a native modal; neither changes the row height or the question.

   And the `…` shares a line with Approve · Reject. It used to be one more
   flex item after them, and on a 390px phone that line was ~250px wide: the
   two verbs fit, the `…` did not, and it dropped to a line of its own under
   them (`2026-09-16`, seen on a phone the day it shipped). It lives under the
   vote now (`QRow`'s `menu` slot), and this test says so in pixels. */
test("a ban hides behind the row's … menu, asks first, and Cancel changes nothing", async () => {
  test.skip(!seed.moderator.orgId, "the Clerk instance has no org:moderator role");

  const wide = moderator.viewportSize()!;
  await moderator.setViewportSize({ width: 390, height: 844 });
  await moderator.goto(`/rooms/${code}`);

  const first = moderator.locator(".qrow").first();
  const text = (await first.locator(".qrow__text").textContent())!;
  const more = first.getByRole("button", { name: "More actions" });

  // Not in the row. The routine controls are there; the ban is not one of them.
  await expect(first.getByRole("button", { name: "Ban", exact: true })).toHaveCount(0);
  await expect(first.getByRole("button", { name: "Ban participant" })).toHaveCount(0);

  // Every rect is read together; the trigger still sits beside the verbs.
  await expect.poll(() => moderator.evaluate(() => {
    const row = document.querySelector('.qrow')!;
    const buttons = [...row.querySelectorAll('button')];
    const rect = (name: string) => buttons.find(button => button.textContent?.trim() === name)!.getBoundingClientRect();
    const approve = rect('Approve'), reject = rect('Reject');
    const dots = row.querySelector('.more')!.getBoundingClientRect();
    const failures: string[] = [];
    if (Math.abs(reject.top - approve.top) > 1) failures.push('verbs do not share a line');
    if (Math.abs(dots.bottom - approve.bottom) > 1 || dots.left < reject.right) failures.push('More moved away from verbs');
    return failures;
  })).toEqual([]);

  const before = await measureOverlay(moderator, '.qrow');
  await more.click();
  await expectOverlay(moderator, '.qrow', before.row!.height);
  await first.getByRole('button', { name: 'Ban participant' }).click();
  const dialog = first.getByRole('dialog', { name: 'Confirm the ban', exact: true });
  const confirm = dialog.getByRole('button', { name: 'Ban', exact: true });
  const cancel = dialog.getByRole('button', { name: 'Cancel' });
  await expect(confirm).toBeVisible();
  await expect(cancel).toBeFocused();
  await expect(dialog).toContainText('Ban them from every room this workspace owns for 24 hours?');
  await expect(dialog).toContainText('They can take part again when the 24-hour ban ends.');
  await expectDialogGeometry(moderator);

  // Cancel is a real way out: nothing was sent, the menu is gone, the question
  // is where it was.
  await cancel.click();
  await expect(confirm).toHaveCount(0);
  await expect(first.locator(".overlay--popover")).not.toBeVisible();
  await expect(first.locator(".qrow__text")).toHaveText(text);
  await expect(more).toBeVisible();
  await expect(more).toBeFocused();

  // Escape works from either disclosure step and returns the keyboard to
  // the trigger instead of leaving focus on the content that just unmounted.
  await more.press("Enter");
  await first.getByRole("button", { name: "Ban participant" }).press("Escape");
  await expect(first.locator(".overlay--popover")).not.toBeVisible();
  await expect(more).toBeFocused();

  await more.press("Enter");
  await first.getByRole("button", { name: "Ban participant" }).click();
  await expect(cancel).toBeFocused();
  await cancel.press("Escape");
  await expect(first.locator(".overlay--popover")).not.toBeVisible();
  await expect(more).toBeFocused();
  await expect(first.locator(".qrow__text")).toHaveText(text);

  await moderator.setViewportSize(wide);
});

test("a moderator approves what is waiting, and sends an approved one back", async () => {
  test.skip(!seed.moderator.orgId, "the Clerk instance has no org:moderator role");
  const [alice] = phones.map((c) => c.pages()[0]);

  // `AFTER_REOPEN` was asked into the reopened room and is still waiting.
  await expect(row(moderator, AFTER_REOPEN).getByText("Waiting for you")).toBeVisible();

  const approved = written(moderator, `/rooms/${code}`);
  await row(moderator, AFTER_REOPEN).getByRole("button", { name: "Approve" }).click();
  await approved;

  await alice.reload();
  await expect(row(alice, AFTER_REOPEN)).toBeVisible();
  await expect(row(alice, AFTER_REOPEN).getByText("Waiting for the host")).toHaveCount(0);

  // And the other direction: an approved question can go back to the queue.
  const sentBack = written(moderator, `/rooms/${code}`);
  const approvedRow = row(moderator, AFTER_REOPEN);
  await approvedRow.getByRole("button", { name: "More actions" }).click();
  await approvedRow.getByRole("button", { name: "Send back" }).click();
  await sentBack;

  await expect(row(moderator, AFTER_REOPEN).getByText("Waiting for you")).toBeVisible();

  const [, bob] = phones.map((c) => c.pages()[0]);
  await bob.reload();
  await expect(row(bob, AFTER_REOPEN)).toHaveCount(0);
});

test("a rejected question leaves every screen, its asker's included", async () => {
  test.skip(!seed.moderator.orgId, "the Clerk instance has no org:moderator role");
  const [alice] = phones.map((c) => c.pages()[0]);

  await alice.getByLabel("Ask a question").fill(OFF_TOPIC);
  const asked = written(alice, `/r/${code}`);
  await alice.getByRole("button", { name: "Ask" }).click();
  await asked;

  await moderator.reload();
  const rejected = written(moderator, `/rooms/${code}`);
  await row(moderator, OFF_TOPIC).getByRole("button", { name: "Reject" }).click();
  await rejected;

  await expect(row(moderator, OFF_TOPIC)).toHaveCount(0);

  // Hidden is hidden from everyone, so the person who
  // asked it does not get a rejection notice either — it is simply not there.
  await alice.reload();
  await expect(row(alice, OFF_TOPIC)).toHaveCount(0);

  await projector.reload();
  await expect(projector.getByText(OFF_TOPIC)).toHaveCount(0);
});

test("a ban takes the person's questions down and shuts the room to them", async () => {
  test.skip(!seed.moderator.orgId, "the Clerk instance has no org:moderator role");
  const carol = phones[2].pages()[0];

  await carol.reload();
  await carol.getByLabel("Ask a question").fill(TO_BAN);
  const asked = written(carol, `/r/${code}`);
  await carol.getByRole("button", { name: "Ask" }).click();
  await asked;

  await moderator.reload();
  const target = row(moderator, TO_BAN);
  await target.getByRole("button", { name: "More actions" }).click();
  await target.getByRole("button", { name: "Ban participant" }).click();
  const banned = written(moderator, `/rooms/${code}`);
  await target.getByRole("button", { name: "Ban", exact: true }).click();
  await banned;

  // The question is off the queue with them.
  await expect(row(moderator, TO_BAN)).toHaveCount(0);
  await expect(
    moderator.getByRole("status").filter({ hasText: "Participant banned" }),
  ).toContainText(/about 24 hours.*questions stay hidden/);

  // And the room is shut: the page says so instead of showing a queue they may
  // not act on.
  await carol.reload();
  await expect(carol.getByText("You can’t take part in this room right now.")).toBeVisible();
  await expect(carol.getByText(/You can take part here again in about 24 hours/)).toBeVisible();
  await expect(carol.getByLabel("Ask a question")).toHaveCount(0);

  // The rest of the room is untouched.
  const [alice] = phones.map((c) => c.pages()[0]);
  await alice.reload();
  await expect(alice.getByLabel("Ask a question")).toBeEnabled();
  await openAnswered(alice);
  await expect(row(alice, ROADMAP).locator(".qrow__comment-text")).toHaveText(ANSWER);

  await moderatorContext.close();
});

/* Every dashboard row has the same controls, including rooms after the first.
   The compact table replaces the old expandable consoles without removing a
   room's projector, export or lifecycle actions. */
test.describe("a second open room", () => {
  test.beforeAll(async () => {
    await seedSecondOpenRoom(seed.hostA, "The second session");
  });

  test("gets the same permitted actions as the first", async () => {
    await host.goto("/rooms");
    const live = host.locator(".panel").filter({ has: host.getByRole("heading", { name: "Live", exact: true }) });
    await expect(live.locator(".table__row")).toHaveCount(2);
    await expect(live.locator(".panel__head .panel__count")).toHaveText("2");
    for (const room of await live.locator(".table__row").all()) {
      await room.getByRole("button", { name: "More actions" }).click();
      await expect(room.getByRole("link", { name: "Open projector" })).toBeVisible();
      await expect(room.getByRole("link", { name: "Export Q&A" })).toBeVisible();
      await room.getByRole("button", { name: "Close room" }).click();
      await expect(room.getByText("Stop taking questions?")).toBeVisible();
      await room.getByRole("button", { name: "Cancel", exact: true }).click();
    }
    await expect(host.locator(".marquee, .meters, .room-description, .qr")).toHaveCount(0);
  });

  test("links every row to its own working console", async () => {
    await host.goto("/rooms");
    const second = host.locator(".table__row").filter({ hasText: "The second session" });
    // The seeded question is pending, and a moderated room's pending questions
    // are the queue rather than the room's visible count (`room_stats`).
    await expect(second.locator(".table__stat-value").first()).toHaveText("0");
    await expect(second.locator(".table__stat--waiting .table__stat-value")).toHaveText("1");
    await second.locator(".table__link").click();
    await expect(host).toHaveURL(/\/rooms\/[A-Z0-9]{6}$/);
    await expect(host.locator(".page__title")).toHaveText("The second session");
    await expect(host.getByRole("button", { name: "Approve" }).first()).toBeVisible();
  });

  test("keeps navigation and More as siblings at phone width", async () => {
    await host.setViewportSize({ width: 390, height: 844 });
    await host.goto("/rooms");
    const first = host.locator(".table__row").first();
    await expect(first.locator(".table__link button")).toHaveCount(0);
    const before = await measureOverlay(host, '.table__row');
    await first.getByRole('button', { name: 'More actions' }).click();
    await expectOverlay(host, '.table__row', before.row!.height);
    await host.setViewportSize({ width: 1280, height: 720 });
  });
});
