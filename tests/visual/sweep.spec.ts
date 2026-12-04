import { expect, test as base, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { openOrganizationProfile, readAuthSeed, signInAsHost, type AuthSeed } from "../e2e/support/host";
import { remove, rpc } from "../e2e/support/seeded";
import { expectSurveyResults } from "../e2e/support/survey-results";
import { expectStartsField } from "../e2e/support/date-time";
import { expectPricingGeometry, expectPricingReady } from "../e2e/support/pricing";
import { collapseRoomSettings, expandRoomSettings, openNewRoom } from "../e2e/support/host-disclosures";
import {
  Fixtures, ROLES, THEMES, anonymousPage, captureWidths, clerkReady, contextFor, createSurvey,
  prepareOutput, recordOutcome, scenarioName, theme, writeGallery,
  type FixtureRoom, type Role, type RoomState, type Scenario, type Session,
} from "./support/sweep";

/* Captures for inspection, spanning the screen-state matrix. Targeted
 * regression assertions keep both specs tracking current controls and behavior.
 *
 * Every valid room lifecycle × moderation × description × content combination
 * is photographed at 360, 390, 768, 1280, 1920 and 3840 in both themes, anonymously
 * and as both real members of one organization. A populated console contains
 * all coexisting question/survey states, not a separate fake room per badge.
 * Prepared rooms have only drafts; closing a room closes all live surveys.
 *
 * Real: Clerk sign-in and role permissions, development Postgres, server reads,
 * polling, forms and third-party components. Seeded: room content, anonymous
 * crowd and SQL closing (no email transport). No product component is mocked.
 * The only UI mutations submitted are invalid local forms and anonymous test
 * questions/answers. Nothing sends invitations, buys a plan or emails a recap.
 *
 * Readiness expects prevent a spinner/error page being filed as a screen.
 * F1's result states also check the shared bar/count geometry, bounded labels
 * and the compact projector preview at each width;
 * those assertions do not approve these images.
 * Read test-results/visual/shots/sweep/index.html and the runner's result:
 * a green run is capture completion, never visual approval. */

const test = base.extend<{ fixtures: Fixtures }>({
  fixtures: async ({}, use) => {
    const fixtures = new Fixtures();
    try { await use(fixtures); }
    finally { await fixtures.cleanup(); }
  },
});

// A scenario may write 100+ full-page 4K/phone images. Allow that camera work
// time without changing the existing checklist's timeout or putting visual in gate.
test.describe.configure({ timeout: 360_000 });

let seed: AuthSeed;
const sessions = {} as Record<Role, Session>;

test.beforeAll(async ({ browser }) => {
  await prepareOutput();
  seed = readAuthSeed();
  if (!seed.hostA.orgId || seed.moderator.orgId !== seed.hostA.orgId) {
    throw new Error("The sweep requires hostA and org:moderator in the same test organization; run the auth setup with the configured moderator role.");
  }
  for (const role of ROLES) {
    const context = await contextFor(browser);
    try {
      const page = await context.newPage();
      await signInAsHost(page, role === "admin" ? seed.hostA.email : seed.moderator.email);
      await clerkReady(page);
      if (role === "moderator") await expect(page.getByText("Moderator", { exact: true })).toBeVisible();
      sessions[role] = await context.storageState();
    } finally { await context.close(); }
  }
  // auth-setup deliberately leaves an isolation room. This single-worker
  // harness owns the dedicated test workspace (and resets it at teardown), so
  // remove it before capturing the actual empty dashboard. Every scenario then
  // owns its workspace cascade. Never reset an arbitrary user's organization.
  await remove("workspaces", `clerk_org_id=eq.${seed.hostA.orgId}`);
});

// Rebuild from the append-only on-disk manifest, so Playwright's worker restart
// after a failure cannot lose pictures written by the previous worker.
test.afterAll(async () => { await writeGallery(); });
// This hook precedes fixture teardown. The gallery labels these provisional
// capture-body results and directs the reader to Playwright for cleanup errors.
test.afterEach(async ({}, testInfo) => { await recordOutcome(testInfo.title, testInfo.status ?? "unknown"); });

async function withPages(browser: Browser, roles: readonly (Role | "anonymous")[], run: (pages: Partial<Record<Role | "anonymous", Page>>) => Promise<void>) {
  const contexts: BrowserContext[] = [];
  const pages: Partial<Record<Role | "anonymous", Page>> = {};
  try {
    for (const role of roles) {
      const context = await contextFor(browser, role === "anonymous" ? undefined : sessions[role]);
      contexts.push(context);
      pages[role] = await anonymousPage(context);
    }
    await run(pages);
  } finally { await Promise.all(contexts.map(context => context.close())); }
}

async function consoleReady(page: Page, room: FixtureRoom, state: RoomState, role: Role) {
  await expect(page.getByRole("heading", { name: room.name, exact: true })).toBeVisible();
  // Design stage B moved a closed room's surveys into Report and removed the
  // management panel, so waiting for a Surveys heading on a closed console
  // waits for something that is deliberately gone. `npm run visual` is not in
  // `gate`, so this stayed green while the camera was dead on the very screens
  // the design pass changed — found by the independent round, not by a suite.
  if (state === "closed") await expect(page.getByRole("region", { name: "Report", exact: true })).toBeVisible();
  else await expect(page.getByRole("heading", { name: "Surveys", exact: true })).toBeVisible();
  if (state === "prepared") await expect(page.getByText("Upcoming", { exact: true })).toBeVisible();
  if (state === "open") await expect(page.getByRole("heading", { name: "Taking questions", exact: true })).toBeVisible();
  const details = state === "prepared"
    ? page.getByRole("form", { name: "Upcoming room details", exact: true, includeHidden: true })
    : page.getByRole("button", { name: "Edit room name", exact: true, includeHidden: true });
  await expect(page.getByRole("link", { name: "All rooms", exact: true })).toBeVisible();
  await expect(page.locator(".bar__home")).toHaveAttribute("href", "/rooms");
  // The chooser, not a button name: K2 renamed every control inside it, and a
  // regex matching nothing satisfies both branches below whether the control is
  // absent or merely renamed.
  const moderation = page.getByRole("group", { name: "Moderation mode", exact: true, includeHidden: true });
  await expect(page.locator("summary").filter({ hasText: "Room settings" })).toBeVisible();
  if (role === "admin") {
    await expect(details).toBeHidden();
    await expect(moderation).toBeHidden();
  } else {
    await expect(details).toHaveCount(0);
    await expect(moderation).toHaveCount(0);
  }
  await clerkReady(page);
}

async function audienceReady(page: Page, room: FixtureRoom, state: RoomState) {
  await expect(page.locator(".roomhead__name")).toHaveText(room.name);
  if (state === "prepared") await expect(page.getByText("This room hasn't opened yet", { exact: true })).toBeVisible();
  else await expect(page.getByRole("textbox", { name: "Ask a question", exact: true })).toBeVisible();
}

async function projectorReady(page: Page, room: FixtureRoom, state: RoomState = "open") {
  await expect(page.getByRole("heading", { name: room.name, exact: true })).toBeVisible();
  await expect(page.locator(".projector .qr__code")).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Question view", exact: true })).toHaveCount(0);
  // The wall says one thing about its queue, never two. Ranked rows and the
  // empty-state note are alternatives, and the note is a `ProjectorNote` rather
  // than a question row so it cannot arrive numbered `01` with `0` votes — the
  // defect a person found in this sweep's own images, which every assertion in
  // the repo had looked straight past. It lives here as well as in the unit
  // tests because only a rendered page can show the note has kept its size.
  // `prepared` is excluded because it renders neither: the main column holds
  // the title and the survey and nothing about a queue that cannot exist yet.
  if (state !== "prepared") {
    const note = page.locator(".projector .projector__note");
    const rows = page.locator(".projector .projector__q");
    if (await rows.count()) await expect(note).toHaveCount(0);
    else await expect(note).toHaveCount(1);
  }
}

// Keep scenarios independent: a failed screen ends this scenario, not all later
// room states. No serial test group makes Playwright skip the remaining matrix.
for (const state of ["prepared", "open", "closed"] as const) {
  for (const moderated of [true, false]) {
    for (const description of [true, false]) {
      for (const populated of [false, true]) {
        const scenario: Scenario = { state, moderated, description, populated };
        const name = scenarioName(scenario);
        test(`sweep ${name}`, async ({ browser, fixtures }) => {
          const member = await fixtures.room(await fixtures.workspace(seed.hostA.orgId!), scenario);
          const publicRoom = await fixtures.room(await fixtures.workspace(), scenario);
          await withPages(browser, ["anonymous", ...ROLES], async pages => {
            for (const palette of THEMES) {
              const audience = pages.anonymous!;
              await theme(audience, palette);
              await audience.goto(`/r/${publicRoom.code}`);
              await audienceReady(audience, publicRoom, state);
              await captureWidths(audience, `${name}__audience-live`, "anonymous", palette);
              if (state !== "prepared") {
                await audience.getByRole("link", { name: /^Answered \(\d+\)$/ }).click();
                await expect(audience).toHaveURL(new RegExp(`/r/${publicRoom.code}\\?.*view=answered`));
                await expect(audience.getByRole("link", { name: /^Answered \(\d+\)$/ })).toHaveAttribute("aria-current", "page");
                await audienceReady(audience, publicRoom, state);
                await captureWidths(audience, `${name}__audience-answered`, "anonymous", palette);
              }
              await audience.goto(`/r/${publicRoom.code}/projector`);
              await projectorReady(audience, publicRoom, state);
              // Even the pinned-dark projector is shot with both the explicit
              // cookie and the emulated scheme, so a broken pin remains visible.
              await captureWidths(audience, `${name}__projector`, "anonymous", palette);

              for (const role of ROLES) {
                const page = pages[role]!;
                await theme(page, palette);
                await page.goto(`/rooms/${member.code}`);
                await consoleReady(page, member, state, role);
                await captureWidths(page, `${name}__console`, role, palette);
                if (state !== "prepared" && populated) {
                  await expect(page.locator(".feed-end")).toBeVisible();
                  await captureWidths(page, `${name}__console-end-of-list`, role, palette, async () => {
                    await page.locator(".feed-end").scrollIntoViewIfNeeded();
                  });
                }
                // The popover holds what the state offers, never a fixed pair:
                // `ROOM_ACTIONS` gives `export-qa` the open and closed states and
                // `export-surveys` all three, so an upcoming room's Export opens
                // on one item. Q&A is excluded there because a room nobody has
                // joined has no questions to export — the absent link is the
                // product, not a missing capture. H1 introduced this block
                // asserting both links in every state, which is why eight
                // prepared scenarios failed the first time this suite ran after
                // it (`2026-09-19`).
                if (role === "admin") {
                  await page.getByRole("button", { name: "Export", exact: true }).click();
                  await captureWidths(page, `${name}__console-export-menu`, role, palette, async () => {
                    await page.getByRole("button", { name: "Export", exact: true }).scrollIntoViewIfNeeded();
                    await expect(page.getByRole("link", { name: "Export surveys", exact: true })).toBeVisible();
                    await expect(page.getByRole("link", { name: "Export Q&A", exact: true })).toHaveCount(state === "prepared" ? 0 : 1);
                  });
                  await page.keyboard.press("Escape");
                }
                await expandRoomSettings(page);
                await captureWidths(page, `${name}__console-settings-expanded`, role, palette);
                // Open/closed names have a second, reachable inline editing state.
                // Prepared names stay in the joint name/Starts form already shown.
                if (role === "admin" && state !== "prepared") {
                  await page.getByRole("button", { name: "Edit room name", exact: true }).click();
                  const editor = page.getByRole("form", { name: "Edit room name", exact: true });
                  await captureWidths(page, `${name}__console-name-editor`, role, palette, async () => {
                    await expect(editor.getByRole("textbox", { name: "Room name", exact: true })).toBeVisible();
                  });
                  await editor.getByRole("button", { name: "Cancel", exact: true }).click();
                }
                // The extracted description editor changes its markup too. One
                // populated fixture per lifecycle covers that shared multiline
                // state across every width/theme without repeating the matrix.
                if (role === "admin" && description && populated && moderated) {
                  await page.getByRole("button", { name: "Edit description", exact: true }).click();
                  const editor = page.getByRole("form", { name: "Edit room description", exact: true });
                  await captureWidths(page, `${name}__console-description-editor`, role, palette, async () => {
                    await expect(editor.getByRole("textbox", { name: "Room description", exact: true })).toBeVisible();
                  });
                  await editor.getByRole("button", { name: "Cancel", exact: true }).click();
                }
                await collapseRoomSettings(page);
                // A closed room offers no QR: nobody can join it, so stage B
                // replaced the join block with a link that reads the Q&A. The
                // absent QR is the fix, not a missing capture.
                if (state !== "closed") {
                  await page.getByRole("button", { name: "Show QR", exact: true }).click();
                  await expect(page.locator(".qr__code")).toBeVisible();
                  await captureWidths(page, `${name}__console-qr-expanded`, role, palette);
                }
                // Prepared rooms have no Questions panel because nobody can
                // join. Their absent audience filter is not a missing capture.
                if (state !== "prepared") {
                  await page.getByRole("link", { name: "Audience view", exact: true }).click();
                  await expect(page).toHaveURL(new RegExp(`/rooms/${member.code}\\?.*view=audience`));
                  await expect(page.getByRole("link", { name: "Audience view", exact: true })).toHaveAttribute("aria-current", "page");
                  await consoleReady(page, member, state, role);
                  await captureWidths(page, `${name}__console-as-room-sees-it`, role, palette);
                  await page.getByRole("link", { name: /^Answered \(\d+\)$/ }).click();
                  await expect(page).toHaveURL(new RegExp(`/rooms/${member.code}\\?.*view=answered`));
                  await expect(page.getByRole("link", { name: /^Answered \(\d+\)$/ })).toHaveAttribute("aria-current", "page");
                  await consoleReady(page, member, state, role);
                  await captureWidths(page, `${name}__console-answered`, role, palette);
                }
              }
            }
          });
        });
      }
    }
  }
}

for (const [path, name, ready] of [
  ["/", "landing", ".lander__hero"],
  ["/pricing", "pricing", "#pricing"],
  ["/privacy", "privacy", ".prose"],
  ["/terms", "terms", ".prose"],
  ["/sign-in", "clerk-sign-in", ".cl-signIn-root"],
  ["/sign-up", "clerk-sign-up", ".cl-signUp-root"],
] as const) {
  test(`sweep public ${name}`, async ({ browser }) => {
    await withPages(browser, ["anonymous"], async pages => {
      const page = pages.anonymous!;
      for (const palette of THEMES) {
        await theme(page, palette);
        await page.goto(path);
        await expect(page.locator(ready)).toBeVisible();
        if (name.startsWith("clerk")) await expect(page.getByLabel("Email address", { exact: true })).toBeVisible();
        const hasPricing = name === "landing" || name === "pricing";
        // Both pages now mount Clerk asynchronously. The landing hero and
        // server summary alone are not a complete picture of either page.
        if (hasPricing) await expectPricingReady(page);
        await captureWidths(page, `public-${name}`, "anonymous", palette,
          hasPricing ? () => expectPricingGeometry(page) : undefined);
      }
    });
  });
}

test("sweep empty dashboards and the New room form", async ({ browser, fixtures }) => {
  await fixtures.workspace(seed.hostA.orgId!);
  await withPages(browser, ROLES, async pages => {
    for (const role of ROLES) {
      const page = pages[role]!;
      for (const palette of THEMES) {
        await theme(page, palette);
        await page.goto("/rooms");
        await clerkReady(page);
        await expect(page.getByText("No rooms yet", { exact: true })).toBeVisible();
        await captureWidths(page, "dashboard-empty", role, palette);
        if (role === "admin") {
          const form = await openNewRoom(page);
          const ready = () => expectStartsField(form, /Adding a start time makes Save as upcoming the default/);
          await captureWidths(page, "new-room-starts-empty", role, palette, ready);
          // Blank names are valid (the server supplies a name), so this form
          // is photographed without submitting or inventing an invalid state.
          await form.getByRole("textbox", { name: "Room name", exact: true }).fill("Product review — next quarter's roadmap and open questions");
          await form.getByLabel("Starts (optional)", { exact: true }).fill("2027-03-25T15:30");
          await form.locator(".check").click();
          await expect(form.locator('button[type="submit"]').first()).toHaveText("Save as upcoming");
          await captureWidths(page, "new-room-filled-unmoderated-scheduled", role, palette, ready);
          await form.getByLabel("Starts (optional)", { exact: true }).fill("");
          await expect(form.locator('button[type="submit"]').first()).toHaveText("Open now");
          await captureWidths(page, "new-room-starts-cleared", role, palette, ready);
        }
      }
    }
  });
});

test("sweep prepared Starts empty, filled and cleared", async ({ browser, fixtures }) => {
  const room = await fixtures.room(await fixtures.workspace(seed.hostA.orgId!), {
    state: "prepared", moderated: true, description: false, populated: false,
  });
  await withPages(browser, ["admin"], async pages => {
    const page = pages.admin!;
    for (const palette of THEMES) {
      await theme(page, palette);
      await page.goto(`/rooms/${room.code}`);
      await consoleReady(page, room, "prepared", "admin");
      await expandRoomSettings(page);
      const form = page.getByRole("form", { name: "Upcoming room details", exact: true });
      const starts = form.getByLabel("Starts (optional)", { exact: true });
      const ready = () => expectStartsField(form, /This time is a label; the room opens when you choose Open now/);
      // These are local edits only: the prepared room keeps its persisted time.
      await starts.fill("");
      await captureWidths(page, "prepared-starts-empty", "admin", palette, ready);
      await starts.fill("2027-03-25T15:30");
      await captureWidths(page, "prepared-starts-filled", "admin", palette, ready);
      await starts.fill("");
      await captureWidths(page, "prepared-starts-cleared", "admin", palette, ready);
    }
  });
});

test("sweep dashboard with live, upcoming and past rooms", async ({ browser, fixtures }) => {
  const workspace = await fixtures.workspace(seed.hostA.orgId!);
  // Close first, so the fixture never bypasses the host's one-open-room quota.
  for (const state of ["closed", "prepared", "open"] as const) {
    await fixtures.room(workspace, { state, moderated: true, description: true, populated: true });
  }
  await withPages(browser, ROLES, async pages => {
    for (const role of ROLES) {
      const page = pages[role]!;
      for (const palette of THEMES) {
        await theme(page, palette);
        await page.goto("/rooms");
        await clerkReady(page);
        await expect(page.getByRole("heading", { name: "Past", exact: true })).toBeVisible();
        await captureWidths(page, "dashboard-live-upcoming-past", role, palette, async () => {
          await expect(page.locator(".table__stat--waiting").first()).toBeVisible();
        });
        {
          // RoomMore owns the second export surface. A closed disclosure never
          // photographs its links, even in a complete dashboard capture.
          const live = page.locator("section.panel").filter({ has: page.getByRole("heading", { name: "Live", exact: true }) });
          const trigger = live.getByRole("button", { name: "More actions", exact: true });
          await trigger.click();
          await captureWidths(page, role === "admin" ? "dashboard-live-room-export-menu" : "dashboard-live-room-projector-menu", role, palette, async () => {
            await trigger.scrollIntoViewIfNeeded();
            await expect(live.getByRole("group", { name: "More actions", exact: true })).toBeVisible();
            await expect(live.getByRole("link", { name: role === "admin" ? "Export surveys" : "Open projector", exact: true })).toBeVisible();
          });
          if (role === "admin") {
            await live.getByRole("button", { name: "Close room", exact: true }).click();
            const dialog = page.getByRole("dialog", { name: "Close room", exact: true });
            await captureWidths(page, "dashboard-close-room-dialog", role, palette, async () => { await expect(dialog).toBeVisible(); });
            await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
          } else await page.keyboard.press("Escape");
        }
      }
    }
  });
});

test("sweep E2 console confirmations and question and survey popovers", async ({ browser, fixtures }) => {
  const workspace = await fixtures.workspace(seed.hostA.orgId!);
  const room = await fixtures.room(workspace, { state: "open", moderated: true, description: true, populated: true });
  const prepared = await fixtures.room(workspace, { state: "prepared", moderated: false, description: false, populated: true });
  await withPages(browser, ROLES, async pages => {
    for (const role of ROLES) for (const palette of THEMES) {
      const page = pages[role]!;
      await theme(page, palette);
      await page.goto(`/rooms/${room.code}`);
      await consoleReady(page, room, "open", role);
      if (role === "admin") {
        await expandRoomSettings(page);
        // K2 made moderation a three-valued chooser, so the gesture that used
        // to flip a switch off is picking None inside its own group — which is
        // why these are locators now rather than two button names.
        for (const [trigger, dialogName, surface] of [
          [page.getByRole("group", { name: "Moderation mode", exact: true })
            .getByRole("button", { name: "No moderation", exact: true }), "Confirm moderation change", "console-moderation-off-dialog"],
          [page.getByRole("button", { name: "Close room", exact: true }), "Close room", "console-close-revealed-survey-dialog"],
        ] as const) {
          await trigger.click();
          const dialog = page.getByRole("dialog", { name: dialogName, exact: true });
          await captureWidths(page, surface, role, palette, async () => { await expect(dialog).toBeVisible(); });
          await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
        }
      }
      // Both roles can ban and manage surveys. Cancel each question before
      // walking to the next one: no destructive mutation consumes a fixture.
      for (const [container, item, dialogName, surface] of [
        [page.locator(".qrow").first(), "Ban participant", "Confirm the ban", "question-ban"],
        [page.getByRole("article", { name: room.draft!.question, exact: true }), "Delete survey", "Delete survey", "survey-delete"],
      ] as const) {
        const trigger = container.getByRole("button", { name: "More actions", exact: true });
        await trigger.click();
        await captureWidths(page, `${surface}-popover`, role, palette, async () => {
          await trigger.scrollIntoViewIfNeeded();
          await expect(container.getByRole("group", { name: "More actions", exact: true })).toBeVisible();
        });
        await container.getByRole("button", { name: item, exact: true }).click();
        const dialog = page.getByRole("dialog", { name: dialogName, exact: true });
        await captureWidths(page, `${surface}-dialog`, role, palette, async () => { await expect(dialog).toBeVisible(); });
        await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
      }
      const closed = page.getByRole("article", { name: room.closed!.question, exact: true });
      const duplicate = closed.getByRole("button", { name: "More actions", exact: true });
      await duplicate.click();
      await captureWidths(page, "survey-duplicate-popover", role, palette, async () => {
        await duplicate.scrollIntoViewIfNeeded();
        await expect(closed.getByRole("button", { name: "Duplicate as a draft in this room", exact: true })).toBeVisible();
      });
      await page.keyboard.press("Escape");
      if (role === "admin") {
        await page.goto(`/rooms/${prepared.code}`);
        await consoleReady(page, prepared, "prepared", role);
        await expandRoomSettings(page);
        // The prepared fixture is created `moderated: false` (line 390), so
        // Manual is the move that used to be "Turn moderation on".
        await page.getByRole("group", { name: "Moderation mode", exact: true })
          .getByRole("button", { name: "Human moderation", exact: true }).click();
        const moderation = page.getByRole("dialog", { name: "Confirm moderation change", exact: true });
        await captureWidths(page, "console-moderation-on-dialog", role, palette, async () => { await expect(moderation).toBeVisible(); });
        await moderation.getByRole("button", { name: "Cancel", exact: true }).click();
        const trigger = page.locator(".page__head").getByRole("button", { name: "More actions", exact: true });
        await trigger.click();
        await captureWidths(page, "prepared-room-delete-popover", role, palette, async () => {
          await trigger.scrollIntoViewIfNeeded();
          await expect(page.getByRole("button", { name: "Delete room", exact: true })).toBeVisible();
        });
        await page.getByRole("button", { name: "Delete room", exact: true }).click();
        const dialog = page.getByRole("dialog", { name: "Delete upcoming room", exact: true });
        await captureWidths(page, "prepared-room-delete-dialog", role, palette, async () => { await expect(dialog).toBeVisible(); });
        await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
      }
    }
  });
});

test("sweep real Clerk organization settings", async ({ browser, fixtures }) => {
  await fixtures.workspace(seed.hostA.orgId!);
  // The moderator has no settings permission; its real screens are swept in
  // the room matrix. Photographing a 404 as 'moderator settings' would be a lie.
  await withPages(browser, ["admin"], async pages => {
    const page = pages.admin!;
    for (const palette of THEMES) {
      await theme(page, palette);
      // One organization profile: both custom pages and Clerk's Members tab.
      await page.goto("/rooms");
      await openOrganizationProfile(page, "Organization logo");
      await expect(page.locator(".cl-organizationProfile-root")).toBeVisible();
      await expect(page.getByRole("heading", { name: "Organization logo", exact: true })).toBeVisible();
      await captureWidths(page, "settings-organization-logo", "admin", palette);
      await page.locator(".cl-organizationProfile-root").getByRole("button", { name: "API tokens", exact: true }).click();
      await expect(page.getByRole("heading", { name: "API tokens", exact: true })).toBeVisible();
      await captureWidths(page, "settings-api-tokens", "admin", palette);
      await page.locator(".cl-organizationProfile-root").getByRole("button", { name: "Members", exact: true }).click();
      await expect(page.locator(".cl-organizationProfile-root .cl-profileSection").first()).toBeVisible();
      await captureWidths(page, "settings-clerk-organization-profile", "admin", palette);
      await page.keyboard.press("Escape");
    }
  });
});

test("sweep signed-in pricing for each role", async ({ browser }) => {
  await withPages(browser, ROLES, async pages => {
    for (const role of ROLES) {
      const page = pages[role]!;
      for (const palette of THEMES) {
        await theme(page, palette);
        await page.goto("/pricing");
        await expectPricingReady(page);
        await captureWidths(page, "pricing-clerk-organization-plans", role, palette, () => expectPricingGeometry(page));
      }
    }
  });
});

// Closed is deliberately absent: design stage B moved a closed room's surveys
// into Report read-only and took the management panel away, so there is no
// editor to photograph there. The closed console's survey cards are shot by the
// room matrix instead. Reopening restores everything below.
for (const state of ["prepared", "open"] as const) {
  test(`sweep survey editors in ${state} rooms`, async ({ browser, fixtures }) => {
    const room = await fixtures.room(await fixtures.workspace(seed.hostA.orgId!), { state, moderated: true, description: true, populated: true });
    await withPages(browser, ROLES, async pages => {
      for (const role of ROLES) {
        const page = pages[role]!;
        for (const palette of THEMES) {
          await theme(page, palette);
          await page.goto(`/rooms/${room.code}`);
          await consoleReady(page, room, state, role);
          await page.getByRole("button", { name: "New survey", exact: true }).click();
          const editor = page.getByRole("form", { name: "New survey", exact: true });
          await expect(editor.getByRole("textbox", { name: "Survey question", exact: true })).toBeVisible();
          await expect(editor.getByRole("textbox", { name: "Survey question", exact: true })).not.toHaveValue("");
          await captureWidths(page, `survey-editor-${state}-new-prefilled`, role, palette);
          await editor.getByRole("group", { name: "Survey type", exact: true }).getByRole("button", { name: "Rating", exact: true }).click();
          await expect(editor.getByRole("textbox", { name: "Low end label (optional)", exact: true })).not.toHaveValue("");
          await captureWidths(page, `survey-editor-${state}-rating-five`, role, palette);
          await editor.getByRole("button", { name: "1–10", exact: true }).click();
          await captureWidths(page, `survey-editor-${state}-rating-ten`, role, palette);
          await editor.getByRole("group", { name: "Survey type", exact: true }).getByRole("button", { name: "Quiz", exact: true }).click();
          await expect(editor.getByRole("radio", { name: "Option 1 is correct", exact: true })).toBeChecked();
          await captureWidths(page, `survey-editor-${state}-quiz-prefilled`, role, palette);
          await editor.getByRole("group", { name: "Survey type", exact: true }).getByRole("button", { name: "Word cloud", exact: true }).click();
          await expect(editor.getByRole("textbox", { name: "Survey question", exact: true })).not.toHaveValue("");
          await expect(editor.getByLabel(/Option [0-9]/)).toHaveCount(0);
          await captureWidths(page, `survey-editor-${state}-word-cloud-prefilled`, role, palette);
          await editor.getByRole("textbox", { name: "Survey question", exact: true }).fill("");
          await editor.getByRole("button", { name: "Create survey", exact: true }).click();
          await expect(editor.getByRole("alert")).toBeVisible();
          await captureWidths(page, `survey-editor-${state}-new-validation`, role, palette);
          await editor.getByRole("button", { name: "Cancel", exact: true }).click();
          await page.getByRole("button", { name: "New survey", exact: true }).click();
          await editor.getByRole("textbox", { name: "Survey question", exact: true }).fill("Which examples should we include in the next session, and which would you use first with a small team?");
          // Stage B replaced the mode `<select>` with two `aria-pressed`
          // buttons in a `role="group"`, so `selectOption` has nothing to act on.
          await editor.getByRole("group", { name: "Survey mode", exact: true })
            .getByRole("button", { name: "Multiple choice", exact: true }).click();
          for (let option = 1; option <= 8; option++) {
            if (option > 2) await editor.getByRole("button", { name: "Add option", exact: true }).click();
            await editor.getByRole("textbox", { name: `Option ${option}`, exact: true }).fill(option === 8 ? "A".repeat(80) : `Example ${option}: practical exercises for the whole team`);
          }
          await editor.locator(".check").click();
          await captureWidths(page, `survey-editor-${state}-new-multiple-eight-options`, role, palette);
          await editor.getByRole("button", { name: "Cancel", exact: true }).click();

          // The closed Report repeats each survey read-only. Scope to the
          // management row by its Edit control, not a non-unique article name.
          const draft = page.getByRole("article", { name: room.draft!.question, exact: true })
            .filter({ has: page.getByRole("button", { name: "Edit", exact: true }) });
          await draft.getByRole("button", { name: "Edit", exact: true }).click();
          const edit = page.getByRole("form", { name: "Edit survey", exact: true });
          await expect(edit.getByRole("textbox", { name: "Survey question", exact: true })).toBeVisible();
          await captureWidths(page, `survey-editor-${state}-edit-saved-draft`, role, palette);
          await edit.getByRole("button", { name: "Cancel", exact: true }).click();
          // Live and closed surveys are immutable; the shipped frozen cards
          // are in the console matrix. Closed offers Duplicate, a new draft.
          // Stage B moved Duplicate into the overflow and named its destination,
          // and offers it only while the room is open — a prepared room has
          // never run a survey, so it has no closed one to copy.
          if (room.closed && state === "open") {
            const closed = page.getByRole("article", { name: room.closed.question, exact: true });
            await closed.getByRole("button", { name: "More actions", exact: true }).click();
            await closed.getByRole("group", { name: "More actions", exact: true })
              .getByRole("button", { name: "Duplicate as a draft in this room", exact: true }).click();
            await expect(editor.getByRole("textbox", { name: "Survey question", exact: true })).toHaveValue(room.closed.question);
            await captureWidths(page, `survey-editor-${state}-duplicate-closed`, role, palette);
          }
        }
      }
    });
  });
}

for (const variant of [
  { name: "single", mode: "single", kind: "choice" },
  { name: "multiple", mode: "multiple", kind: "choice" },
  { name: "rating-ten", mode: "single", kind: "rating" },
  { name: "quiz", mode: "single", kind: "quiz" },
  { name: "word-cloud", mode: null, kind: "word_cloud" },
] as const) {
  test(`sweep anonymous ${variant.name} survey choices and visibility`, async ({ browser, fixtures }) => {
    const room = await fixtures.room(await fixtures.workspace(), { state: "open", moderated: true, description: false, populated: false });
    const survey = await createSurvey(room.id,
      variant.kind === "rating" ? "How useful was this session?" : variant.kind === "quiz" ? "Which answer is correct?"
        : variant.kind === "word_cloud" ? "What is one word you are taking away?" : "What should we spend more time on?",
      variant.mode, false, variant.kind);
    await rpc("launch_survey", { p_room_id: room.id, p_survey_id: survey.id });
    await withPages(browser, ["anonymous"], async pages => {
      const page = pages.anonymous!;
      const projector = await anonymousPage(page.context());
      async function shootState(name: string, expected: "private" | "public" | "absent", answered = false, closed = false) {
        for (const palette of THEMES) {
          await theme(page, palette);
          await theme(projector, palette);
          await page.goto(`/r/${room.code}`);
          await audienceReady(page, room, "open");
          if (expected !== "absent") {
            const audienceCard = page.getByRole("article", { name: survey.question, exact: true });
            await expect(audienceCard).toBeVisible();
            if (answered) await expect(variant.kind === "word_cloud"
              ? page.getByText("Thanks — your response is saved.", { exact: true })
              : page.getByText("Your choice", { exact: true }).first()).toBeVisible();
            if (expected === "public" && (answered || closed)) await expect(audienceCard.locator(variant.kind === "word_cloud"
              ? ".survey__word" : ".survey__count").first()).toBeVisible();
            else await expect(audienceCard.locator(".survey__count, .survey__summary, .survey__bar")).toHaveCount(0);
            if (variant.kind === "quiz") await expect(page.getByText("Correct answer", { exact: true }))
              .toHaveCount(expected === "public" && closed ? 1 : 0);
          } else await expect(page.getByRole("article", { name: survey.question, exact: true })).toHaveCount(0);
          await captureWidths(page, `survey-${variant.name}-${name}__audience`, "anonymous", palette,
            expected === "public" && (answered || closed) && variant.kind !== "word_cloud" ? () => expectSurveyResults(page) : undefined);
          await projector.goto(`/r/${room.code}/projector`);
          await projectorReady(projector, room);
          if (expected !== "absent") {
            const projectorCard = projector.getByRole("article", { name: survey.question, exact: true });
            await expect(projectorCard).toBeVisible();
            // Projector reads ignore this context's answered cookie: revealed
            // live totals remain withheld, and appear only after closure. The
            // word cloud is the one kind that does not wait for closure — it
            // has no answer secret, so once revealed its approved words reach
            // everyone including the identity-free wall,
            // and the card carries a `.survey__summary` counting them. That is
            // the disclosure working, not leaking: while results are withheld
            // the SQL omits `respondents`, so `hasSummary` is false and the
            // branch below still asserts a bare card.
            const cloudShowsWords = variant.kind === "word_cloud" && expected === "public";
            if (expected === "public" && closed) await expect(projectorCard.locator(variant.kind === "word_cloud"
              ? ".survey__word" : ".survey__count").first()).toBeVisible();
            else if (cloudShowsWords) await expect(projectorCard.locator(".survey__word").first()).toBeVisible();
            else await expect(projectorCard.locator(".survey__count, .survey__summary, .survey__bar")).toHaveCount(0);
            if (variant.kind === "quiz") await expect(projector.getByText("Correct answer", { exact: true }))
              .toHaveCount(expected === "public" && closed ? 1 : 0);
          } else await expect(projector.getByRole("article", { name: survey.question, exact: true })).toHaveCount(0);
          await captureWidths(projector, `survey-${variant.name}-${name}__projector`, "anonymous", palette,
            expected === "public" && closed && variant.kind !== "word_cloud" ? () => expectSurveyResults(projector) : undefined);
        }
      }
      await shootState("live-private-unanswered", "private");

      /* Design stage D's own shape, and the only one nothing photographed: the
         survey is revealed, it is live, and this phone has not answered it. The
         screen is deliberately identical to a private one — that is the claim —
         so it is shot before the answer below, because every later state in this
         run has already answered and can never show it again. `"private"` here
         names what the screen shows, not what the row says. */
      await rpc("set_survey_results_public", { p_room_id: room.id, p_survey_id: survey.id, p_public: true });
      await shootState("live-revealed-unanswered", "private");
      await rpc("set_survey_results_public", { p_room_id: room.id, p_survey_id: survey.id, p_public: false });

      if (variant.kind === "word_cloud") await page.getByRole("textbox", { name: "Your response", exact: true }).fill("Clarity");
      else {
        const card = page.getByRole("article", { name: survey.question, exact: true });
        await card.locator(".survey__choice").nth(0).click();
        if (variant.mode === "multiple") await card.locator(".survey__choice").nth(1).click();
      }
      const answered = page.waitForResponse(response => response.url().includes(`/r/${room.code}/participate`) && response.request().method() === "POST");
      await page.getByRole("article", { name: survey.question, exact: true })
        .getByRole("button", { name: "Answer", exact: true }).click();
      await answered;
      await expect(variant.kind === "word_cloud" ? page.getByText("Thanks — your response is saved.", { exact: true })
        : page.getByText("Your choice", { exact: true }).first()).toBeVisible();
      await shootState("live-private-answered", "private", true);

      await page.getByRole("textbox", { name: "Ask a question", exact: true }).fill("My question is still waiting for the moderator — only this phone can see it.");
      const asked = page.waitForResponse(response => response.url().includes(`/r/${room.code}/participate`) && response.request().method() === "POST");
      await page.getByRole("button", { name: "Ask", exact: true }).click();
      await asked;
      await expect(page.getByText("Waiting for the host", { exact: true })).toBeVisible();
      await shootState("live-private-own-pending-question", "private", true);

      await rpc("set_survey_results_public", { p_room_id: room.id, p_survey_id: survey.id, p_public: true });
      await shootState("live-results-revealed", "public", true);
      await rpc("close_survey", { p_room_id: room.id, p_survey_id: survey.id });
      await shootState("closed-results-revealed", "public", true, true);
      await rpc("set_survey_results_public", { p_room_id: room.id, p_survey_id: survey.id, p_public: false });
      await shootState("closed-private-no-card", "absent");
    });
  });
}
