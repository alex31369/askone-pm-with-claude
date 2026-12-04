import { expect, type Locator, type Page } from "@playwright/test";

/** Act through the visible disclosures; never force hidden fields into view. */
export async function openNewRoom(page: Page) {
  const trigger = page.getByRole("button", { name: "New room", exact: true });
  const opening = await trigger.getAttribute("aria-expanded") !== "true";
  if (opening) await trigger.click();
  const form = page.getByRole("form", { name: "New room", exact: true });
  await expect(form).toBeVisible();
  if (opening) await expect(form.getByRole("textbox", { name: "Room name", exact: true })).toBeFocused();
  await expect(trigger).toHaveAttribute("aria-expanded", "true");
  return form;
}

/** Resting-screen readiness must not open this: expanded settings are a
 * separate capture, including for the role that can only read them.
 *
 * The summary is addressed as a **direct child**. K3 put a second `<details>`
 * inside this panel — the AI option's "What the AI checks" disclosure — so
 * `.locator("summary")`, which is any descendant, went from one match to two
 * and every journey through this helper died on a strict-mode violation. Six
 * specs in one gate, none of them about moderation, all reporting a locator
 * error rather than anything to do with the screen that changed. A disclosure
 * that can contain another disclosure must be addressed by structure, not by
 * descent. (`2026-09-21`, K3 gate 3.) */
const settingsSummary = (page: Page) => page.locator("details.panel--disclosure > summary");

/** At the phone layout the member console shows one section at a time (owner,
 *  `2026-11-07`, design review call 3). Choose one the way a person does, by
 *  its segment; wider than a phone there are no segments and every section
 *  already stands, so this does nothing. */
export async function showConsoleSection(page: Page, name: "Questions" | "Surveys" | "Report" | "Settings") {
  const segments = page.getByRole("group", { name: "Console section", exact: true });
  if (!await segments.isVisible()) return;
  // A segment with work waiting carries its count in its name, so a screen
  // reader hears the queue ("Questions, 2 waiting", round 1 of 2026-11-07);
  // match the label with or without it (review round 3, 2026-11-08).
  const segment = segments.getByRole("button", { name: new RegExp(`^${name}(?:, \\d+ waiting)?$`) });
  await segment.click();
  await expect(segment).toHaveAttribute("aria-pressed", "true");
}

/** A closed or draft survey folds to one line on the console (call 3); open
 *  it the way a person does, by its line, before reading or pressing what is
 *  inside. The fold is waited for, not counted: right after Create survey or
 *  Close survey the card on screen is the one from before the refresh (none
 *  yet, or a live card that does not fold), and counting then would find no
 *  fold, skip it, and leave the controls folded away a moment later. */
export async function unfoldSurvey(card: Locator) {
  const fold = card.locator("details.survey__fold");
  await expect(fold, "a draft or closed survey folds to one line").toHaveCount(1);
  if (await fold.getAttribute("open") === null) await fold.locator("> summary").click();
  await expect(fold).toHaveAttribute("open", "");
  return card;
}

/** Every folded card in a list that is already drawn, leaving a live card,
 *  which does not fold, as it is. */
export async function unfoldSurveys(cards: Locator) {
  for (const card of await cards.all()) {
    if (await card.locator("details.survey__fold").count()) await unfoldSurvey(card);
  }
}

export async function expandRoomSettings(page: Page) {
  await showConsoleSection(page, "Settings");
  const disclosure = page.locator("details.panel--disclosure");
  if (await disclosure.getAttribute("open") === null) await settingsSummary(page).click();
  await expect(disclosure).toHaveAttribute("open", "");
  return disclosure;
}

export async function collapseRoomSettings(page: Page) {
  await showConsoleSection(page, "Settings");
  const disclosure = page.locator("details.panel--disclosure");
  if (await disclosure.getAttribute("open") !== null) await settingsSummary(page).click();
  await expect(disclosure).not.toHaveAttribute("open", "");
}

export async function openExports(page: Page) {
  const trigger = page.getByRole("button", { name: "Export", exact: true });
  if (await trigger.getAttribute("aria-expanded") !== "true") await trigger.click();
  await expect(page.getByRole("group", { name: "Export", exact: true })).toBeVisible();
}

/** Picks a moderation mode on the New room form, and asserts what the form was
 *  offering before the click.
 *
 *  AI became the default on `2026-09-21`, which quietly changed what several
 *  journeys were testing: a spec that relied on the default to get a question
 *  into the moderator's queue would now get the harness's deterministic
 *  classifier approving it on sight, and would fail much later on an empty
 *  queue with nothing pointing at the default. So a journey that needs a
 *  particular mode says so here, and gets the default asserted in the same
 *  call — one place to change when the default moves again. */
export async function chooseModeration(form: Locator, mode: "No moderation" | "AI moderation" | "Human moderation") {
  const modes = form.getByRole("group", { name: "Moderation mode", exact: true });
  await expect(modes.getByRole("button", { name: /^AI moderation/ })).toHaveAttribute("aria-pressed", "true");
  const wanted = mode === "AI moderation"
    ? modes.getByRole("button", { name: /^AI moderation/ })
    : modes.getByRole("button", { name: mode, exact: true });
  await wanted.click();
  await expect(wanted).toHaveAttribute("aria-pressed", "true");
  return modes;
}
