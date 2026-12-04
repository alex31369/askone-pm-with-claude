import { openNewRoom } from "./support/host-disclosures";
import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { readAuthSeed, signInAsHost } from "./support/host";

/* The other half of "a host's own rooms": what a second host, and a person with
   no account at all, get when they ask for a room that is not theirs.
 *
 * The server-side rule is pinned by `tests/integration/isolation.test.ts`. This
 * is the same rule reached the way a person reaches it — through the browser,
 * with a real Clerk session on the request — because a route that forgot to
 * check would pass every unit test in the repository.
 *
 * The room it asks for is seeded by `auth-setup.ts` into host A's workspace, so
 * this spec depends on no other spec having run. */

test.describe.configure({ mode: "serial" });

const seed = readAuthSeed();
const MINE = `/rooms/${seed.otherRoomCode}`;
const PUBLIC = `/r/${seed.otherRoomCode}`;

let context: BrowserContext;
let page: Page;

test.beforeAll(async ({ browser }) => {
  context = await browser.newContext();
  page = await context.newPage();
});

test.afterAll(async () => {
  await context?.close();
});

test("a stranger with no account is sent to sign in, not to a room", async ({ browser }) => {
  const anonymous = await browser.newContext();
  const visitor = await anonymous.newPage();

  await visitor.goto("/rooms");
  await expect(visitor).toHaveURL(/\/sign-in/);

  // Including the deep link to one room: the member route checks for itself,
  // rather than trusting a path list in `proxy.ts`.
  await visitor.goto(MINE);
  await expect(visitor).toHaveURL(/\/sign-in/);

  // ...and the server's redirect carries the room back, so a host following an
  // API reply's host_url or the close email lands on that room after signing
  // in, not on the list (2026-11-07, the clerk-production adoption pass). Read
  // off the redirect itself: Clerk's component may rewrite the address after.
  const bounce = await anonymous.request.get(MINE, { maxRedirects: 0 });
  expect(bounce.status()).toBeGreaterThanOrEqual(300);
  expect(bounce.status()).toBeLessThan(400);
  const target = new URL(bounce.headers().location ?? "", visitor.url());
  expect(target.pathname).toBe("/sign-in");
  expect(target.searchParams.get("redirect_url")).toBe(MINE);

  await anonymous.close();
});

test("a second host signs in and finds an empty console", async () => {
  await signInAsHost(page, seed.hostB.email);

  await expect(page.locator(".page__title")).toHaveText("Rooms");
  await expect(page.getByText("No rooms yet")).toBeVisible();
  // One form, one Open now. The empty state used to carry a second submitter
  // for the same form that no pending or quota state reached, so it stayed
  // clickable while the form's own buttons were greyed out mid-save.
  await openNewRoom(page);
  await expect(page.getByRole("button", { name: "Open now", exact: true })).toHaveCount(1);
  // Not one row of host A's — not the closed room, not its name.
  await expect(page.getByText(seed.otherRoomName)).toHaveCount(0);
  await expect(page.locator(".table__row")).toHaveCount(0);
});

test("host A's room, asked for by host B, is a 404 like any wrong code", async () => {
  await page.goto(MINE);

  await expect(page.getByText("This room isn’t open.")).toBeVisible();
  // Not-found and not-owned are the same answer, so guessing tells you nothing.
  await page.goto("/rooms/ZZZZZZ");
  await expect(page.getByText("This room isn’t open.")).toBeVisible();
});

test("the same room's public page is open to them, because it is open to anyone", async () => {
  await page.goto(PUBLIC);
  await expect(page.getByText(seed.otherRoomName)).toBeVisible();
  // Closed: readable, and taking nothing.
  await expect(page.getByRole("button", { name: "Ask" })).toBeDisabled();

  await page.goto(`${PUBLIC}/projector`);
  await expect(page.getByRole("heading", { name: seed.otherRoomName })).toBeVisible();
});
