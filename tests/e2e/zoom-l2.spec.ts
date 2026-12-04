import { unfoldSurvey } from "./support/host-disclosures";
import { expect, test } from "@playwright/test";
import { WALL_EMPTY_TITLE } from "../../src/components/screens/ProjectorScreen";
import { ROOM_OFFER } from "../../src/components/kit/RoomBrand";
import { BASE_URL } from "./support/server";
import { select } from "./support/seeded";
import { zoomActor, zoomHome } from "./support/zoom";

/* L2 (owner, `2026-10-01`): Zoom's app webview opens no browser and shares the
   panel itself as the wall, so the host runs the room from another screen
   through a one-time link, runs surveys from the panel, and the empty wall
   says where questions will land. */
// The fake Zoom parent is a public origin framing localhost; Chromium's
// local-network check would block it, as in `zoom-start.spec.ts`.
test.use({ launchOptions: { args: ["--disable-features=LocalNetworkAccessChecks"] } });
const written = (page: import("@playwright/test").Page) => page.waitForResponse(r =>
  r.request().method() === "POST" && new URL(r.url()).pathname === "/embed/zoom");

test("a Zoom host opens their controls on a second screen once, runs a survey there, and the wall shows it", async ({ browser, context, page }) => {
  const actor = zoomActor();
  const second = await browser.newContext();
  const third = await browser.newContext();
  try {
    const frame = await zoomHome(context, page, actor.uid);
    const started = written(page);
    await frame.getByRole("button", { name: "Start Q&A", exact: true }).click();
    expect((await started).status()).toBe(200);
    await expect(frame.locator(".marquee__cell")).toHaveCount(6);
    const code = (await frame.locator(".marquee__cell").allTextContents()).join("");

    // The admin link (2026-10-06): it says it hands over the room, and it is
    // shown to copy, never opened: no new page appears.
    await expect(frame.getByRole("heading", { name: "Admin link", exact: true })).toBeVisible();
    await expect(frame.getByText("Anyone with this link can run your room", { exact: false })).toBeVisible();
    const pagesBefore = context.pages().length;
    await frame.getByRole("button", { name: "Get admin link", exact: true }).click();
    const field = frame.getByRole("textbox", { name: "Admin link", exact: true });
    await expect(field).toBeVisible();
    const link = await field.inputValue();
    expect(link).toMatch(/\/h\/[A-Za-z0-9_-]{43}$/);
    expect(context.pages()).toHaveLength(pagesBefore);
    // No QR for a link that hands over the room (owner, 2026-10-06). The field
    // is proved present above, so this absence is about the issued link. Its
    // copy control is the one every link in the panel uses.
    await expect(frame.locator(".qr")).toHaveCount(0);
    await expect(frame.getByRole("button", { name: "Copy admin link", exact: true })).toHaveClass(/mono-action--icon/);
    // The card is the panel's last visible one (owner, 2026-10-06), below Keep;
    // the closed confirmation dialog's panel comes after it in the document.
    await expect(frame.locator("section.panel:visible").last().getByRole("heading").first()).toHaveText("Admin link");

    // The second screen: the GET strips the code and spends nothing.
    const desk = await second.newPage();
    await desk.goto(link);
    expect(new URL(desk.url()).pathname).toBe("/h");
    await expect(desk.getByText("Open your host controls here?")).toBeVisible();
    await desk.reload();
    await expect(desk.getByRole("button", { name: "Open host controls" })).toBeVisible();
    await desk.getByRole("button", { name: "Open host controls" }).click();
    await desk.waitForURL(`${BASE_URL}/embed/zoom?code=${code}`);
    await expect(desk.getByText("Waiting for you")).toBeVisible();

    // Spent: the same link on another device gets the expired page.
    const stranger = await third.newPage();
    await stranger.goto(link);
    await expect(stranger.getByText("This link has expired or was already used.")).toBeVisible();
    await stranger.goto(`${BASE_URL}/embed/zoom?code=${code}`);
    await expect(stranger.getByText("Waiting for you")).toHaveCount(0);

    // Run a survey from the second screen.
    await desk.getByRole("button", { name: "New survey", exact: true }).click();
    await desk.getByLabel("Survey question", { exact: true }).fill("How familiar are you with OKRs?");
    await desk.getByRole("button", { name: "Create survey", exact: true }).click();
    await expect(desk.getByText("How familiar are you with OKRs?")).toBeVisible();
    // A draft folds to one line (call 3); open it, then launch.
    await unfoldSurvey(desk.getByRole("article", { name: "How familiar are you with OKRs?", exact: true }));
    await desk.getByRole("button", { name: "Launch", exact: true }).click();
    await expect.poll(async () => (await select("surveys", `question=eq.How familiar are you with OKRs?`))
      .filter(row => row.status === "live").length).toBe(1);

    // The wall shows the live survey.
    const wall = await second.newPage();
    await wall.goto(`${BASE_URL}/r/${code}/projector`);
    await expect(wall.getByText("How familiar are you with OKRs?")).toBeVisible();
  } finally {
    await second.close(); await third.close();
    await actor.cleanup();
  }
});

test("the empty wall says where questions will land and keeps the offer in its footer", async ({ context, page }) => {
  const actor = zoomActor();
  try {
    const frame = await zoomHome(context, page, actor.uid);
    await frame.getByRole("button", { name: "Start Q&A", exact: true }).click();
    await expect(frame.locator(".marquee__cell")).toHaveCount(6);
    const code = (await frame.locator(".marquee__cell").allTextContents()).join("");
    const wall = await context.newPage();
    await wall.goto(`${BASE_URL}/r/${code}/projector`);
    await expect(wall.getByText(WALL_EMPTY_TITLE)).toBeVisible();
    // AI rooms are moderated, so the footer says questions are reviewed first.
    const base = wall.locator(".projector__base");
    await expect(base).toContainText(ROOM_OFFER);
    await expect(base).toContainText("Questions are reviewed before they appear");
    // Geometry, not markup: the footer sits below the empty state, at the bottom.
    // Read in one layout, retried while anything settles.
    await expect.poll(() => wall.evaluate(() => {
      const empty = document.querySelector(".projector__empty")!.getBoundingClientRect();
      const foot = document.querySelector(".projector__base")!.getBoundingClientRect();
      return foot.top >= empty.bottom;
    })).toBe(true);
  } finally { await actor.cleanup(); }
});
