import { setupClerkTestingToken } from "@clerk/testing/playwright";
import { expect, type Browser, type BrowserContext, type Locator, type Page } from "@playwright/test";
import { createHash, randomUUID } from "node:crypto";
import { appendFile, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { BASE_URL } from "../../e2e/support/server";
import { insert, remove, rpc, select, update } from "../../e2e/support/seeded";

export const SHOTS = "test-results/visual/shots/sweep";
export const WIDTHS = [360, 390, 768, 1280, 1920, 3840] as const;
export const THEMES = ["dark", "light"] as const;
export const ROLES = ["admin", "moderator"] as const;
export type Role = typeof ROLES[number];
export type Theme = typeof THEMES[number];
export type RoomState = "prepared" | "open" | "closed";
export type Scenario = { state: RoomState; moderated: boolean; description: boolean; populated: boolean };
export type Session = Awaited<ReturnType<BrowserContext["storageState"]>>;
export type FixtureRoom = { id: string; code: string; name: string; draft?: FixtureSurvey; latest?: FixtureSurvey; closed?: FixtureSurvey };
export type FixtureSurvey = { id: string; question: string; options: string[] };

export const QUESTION = {
  pending: "Could we walk through a practical example before moving to the next topic?",
  approved: ("How can a small team use these ideas in its next project, and what would you measure to know whether the change helped? " +
    "Please include an example that accounts for people joining remotely, different time zones, and a limited budget. ").padEnd(299, "?"),
  answered: "Where will we find the session notes and follow-up exercises?",
  pinned: "What is the one thing we should try with our teams tomorrow?",
};
export const DRAFT_QUESTION = "Which topic should we explore in the next workshop?";
export const LIVE_QUESTION = "Which part of this workshop will help you most when you work with your team next week?";
export const CLOSED_QUESTION = "How confident did you feel about this topic before today's session?";

const hash = () => createHash("sha256").update(randomUUID()).digest("hex");

export function scenarioName(scenario: Scenario): string {
  return `room-${scenario.state}-${scenario.moderated ? "moderated" : "unmoderated"}-${scenario.description ? "description" : "no-description"}-${scenario.populated ? "populated" : "empty"}`;
}

/** A per-test owner list, registered immediately after insert. Public fixtures
 * have invented organizations, never the signed-in host's open-room allowance.
 * Member fixtures use the real test organization, one open room at a time. */
export class Fixtures {
  private workspaces = new Set<string>();

  async workspace(orgId = "org_visual_sweep_" + randomUUID()): Promise<string> {
    const [workspace] = await insert("workspaces", { kind: "organization", clerk_org_id: orgId });
    const id = String(workspace.id);
    this.workspaces.add(id);
    return id;
  }

  async cleanup(): Promise<void> {
    // Attempt every cascade even if one fails; retain and report failures rather
    // than silently leaving the remainder behind after the first rejection.
    const results = await Promise.allSettled([...this.workspaces].map(async id => {
      await remove("workspaces", `id=eq.${id}`);
      this.workspaces.delete(id);
    }));
    const failed = results.filter((result): result is PromiseRejectedResult => result.status === "rejected");
    if (failed.length) throw new AggregateError(failed.map(result => result.reason), "Sweep workspace cleanup failed");
  }

  async room(workspaceId: string, scenario: Scenario): Promise<FixtureRoom> {
    const code = "X" + randomUUID().replaceAll("-", "").slice(0, 5).toUpperCase();
    const name = "Product workshop — questions and next steps";
    const common = { p_workspace_id: workspaceId, p_code: code, p_name: name,
      p_moderated: scenario.moderated, p_request_id: randomUUID() };
    const [row] = scenario.state === "prepared"
      ? await rpc("prepare_room", { ...common, p_prepared_limit: 20,
        // Minute-aligned, because that is the only precision a host can produce:
        // `datetime-local` submits `YYYY-MM-DDTHH:mm`. A raw `Date.now()` here put
        // `07:20:56.786 AM` in the Starts field of every prepared capture — a state
        // no user can reach, photographed 480 times. `instantToWallTime` was right
        // to render it: it preserves what is stored rather than rounding it.
        p_starts_at: new Date(Math.ceil((Date.now() + 86_400_000) / 60_000) * 60_000).toISOString(), p_starts_tz: "Europe/Warsaw" })
      : await rpc("open_room", { ...common, p_participant_cap: 100, p_open_limit: 1 });
    const room: FixtureRoom = { id: String(row.id), code, name };
    if (scenario.description) {
      // Description has no SQL RPC; this is the same scoped column update used
      // by the server. Lifecycle and quota-bearing writes below use their RPCs.
      await update("rooms", `id=eq.${room.id}`, { description:
        "Bring questions about discovery, delivery, and decisions that need a second pair of eyes.\n" +
        "Host notes: leave time for remote participants, then finish with the survey and a short recap." });
    }
    if (scenario.populated) {
      room.draft = await createSurvey(room.id, DRAFT_QUESTION, "single", false);
      // Prepared rooms cannot admit participants or launch a survey. Their
      // populated state is a saved draft, not impossible historical answers.
      if (scenario.state !== "prepared") {
        const people: string[] = [];
        for (let index = 0; index < 4; index++) {
          const [person] = await rpc("join_room", { p_room_id: room.id, p_token_hash: hash() });
          people.push(String(person.id));
        }
        await rpc("set_participant_name", { p_room_id: room.id, p_participant_id: people[0], p_name: "Alexandra Whitfield-Chen" });
        for (const [index, state] of (["pending", "approved", "answered", "pinned"] as const).entries()) {
          const [question] = await rpc("ask_question", { p_room_id: room.id, p_participant_id: people[index],
            p_body: QUESTION[state], p_request_id: randomUUID() });
          const target = state === "pinned" ? "approved" : state;
          if (question.status !== target) {
            // An unmoderated question can be sent back to pending by a member;
            // this uses that real transition, not a fabricated insert state.
            if (target === "answered" && question.status === "pending") {
              await rpc("set_question_status", { p_room_id: room.id, p_question_id: question.id, p_from: ["pending"], p_to: "approved" });
              question.status = "approved";
            }
            await rpc("set_question_status", { p_room_id: room.id, p_question_id: question.id, p_from: [question.status], p_to: target });
          }
          if (state === "pinned") {
            await rpc("set_question_pinned", { p_room_id: room.id, p_question_id: question.id, p_pinned: true });
            for (const person of people.slice(0, 2)) {
              await rpc("set_vote", { p_question_id: question.id, p_participant_id: person, p_voted: true });
            }
          }
        }
        room.closed = await createSurvey(room.id, CLOSED_QUESTION, "single", false);
        await rpc("launch_survey", { p_room_id: room.id, p_survey_id: room.closed.id });
        await rpc("answer_survey", { p_survey_id: room.closed.id, p_participant_id: people[0], p_option_ids: [room.closed.options[0]] });
        await rpc("close_survey", { p_room_id: room.id, p_survey_id: room.closed.id });
        room.latest = await createSurvey(room.id, LIVE_QUESTION, "multiple", true);
        await rpc("launch_survey", { p_room_id: room.id, p_survey_id: room.latest.id });
        for (const [index, person] of people.entries()) {
          await rpc("answer_survey", { p_survey_id: room.latest.id, p_participant_id: person,
            p_option_ids: index % 2 ? room.latest.options.slice(0, 2) : [room.latest.options[1]] });
        }
      }
    }
    // Close through the database transaction: it closes the live survey and
    // records the report's receipt, without invoking the app's email transport.
    if (scenario.state === "closed") await rpc("close_room", { p_room_id: room.id, p_recipient_hash: hash() });
    return room;
  }
}

export async function createSurvey(roomId: string, question: string, mode: "single" | "multiple" | null,
  resultsPublic: boolean, kind: "choice" | "rating" | "quiz" | "word_cloud" = "choice"): Promise<FixtureSurvey> {
  const scores = kind === "rating" ? Array.from({ length: 10 }, (_, index) => index + 1) : undefined;
  const options = kind === "rating" ? scores!.map(String) : kind === "word_cloud" ? [] : [
    "Practical examples we can use with the team next week", "More discussion and hands-on exercises", "A".repeat(80),
  ];
  const [survey] = await rpc("create_survey", { p_room_id: roomId, p_question: question, p_mode: mode,
    p_results_public: resultsPublic, p_request_id: randomUUID(), p_options: options, p_kind: kind === "quiz" ? "choice" : kind,
    p_scores: scores, p_correct_position: kind === "quiz" ? 1 : undefined,
    p_rating_min_label: kind === "rating" ? "Not useful" : undefined,
    p_rating_max_label: kind === "rating" ? "Very useful" : undefined });
  const rows = await select("survey_options", `survey_id=eq.${survey.id}&select=id&order=position`);
  return { id: String(survey.id), question, options: rows.map(option => String(option.id)) };
}

export async function contextFor(browser: Browser, session?: Session): Promise<BrowserContext> {
  return browser.newContext({ baseURL: BASE_URL, storageState: session, colorScheme: "dark",
    viewport: { width: 1280, height: 900 }, deviceScaleFactor: 1 });
}

export async function theme(page: Page, value: Theme): Promise<void> {
  await page.context().addCookies([{ name: "askone-theme", value, url: BASE_URL }]);
  await page.emulateMedia({ colorScheme: value });
}

export async function clerkReady(page: Page): Promise<void> {
  // These are asynchronously mounted, unlike the server's room heading. A
  // photograph taken before they appear is an incomplete member Bar.
  await expect(page.locator(".cl-organizationSwitcherTrigger")).toBeVisible();
  await expect(page.locator(".cl-userButtonTrigger")).toBeVisible();
}

export async function anonymousPage(context: BrowserContext): Promise<Page> {
  const page = await context.newPage();
  await setupClerkTestingToken({ page });
  return page;
}

type Shot = { file: string; surface: string; role: string; theme: Theme; width: number; height: number;
  documentWidth: number; documentHeight: number; path: string };

/** The shared shutter for visual artifacts. A caller chooses exactly one
 * viewport; matrix suites may call it repeatedly, while the bounded release
 * set calls it once per row. Keeping the settle-and-screenshot behavior here
 * prevents the release set from becoming a third camera implementation. */
export async function capturePage(page: Page, path: string, viewport: { width: number; height: number }, ready?: () => Promise<void>,
  /** Painted over before the image is written: a secret a capture has to show
   *  never reaches the PNG (`test-harness`, v1.6.0). */
  mask?: Locator[]) {
  await page.setViewportSize(viewport);
  await page.evaluate(async () => {
    await document.fonts.ready;
    window.scrollTo(0, 0);
    await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
  });
  await ready?.();
  await page.screenshot({ path, fullPage: true, animations: "disabled", mask });
  return page.evaluate(() => ({
    documentWidth: document.documentElement.scrollWidth,
    documentHeight: document.documentElement.scrollHeight,
  }));
}

/** Resizing keeps the actual hydrated screen, including open editors and QR.
 * No geometry or palette is approved here. Overflow dimensions are recorded,
 * since full-page PNGs can be wider than the requested viewport. */
export async function captureWidths(page: Page, surface: string, role: Role | "anonymous", palette: Theme, ready?: () => Promise<void>): Promise<void> {
  for (const width of WIDTHS) {
    const height = width === 360 ? 800 : width === 390 ? 844 : width === 768 ? 1024 : width >= 1920 ? 1080 : 900;
    // Native anchored overlays follow the actual trigger. A width change can
    // move that trigger below the fold; prepare and verify the named state at
    // every width so the camera cannot silently photograph a closed surface.
    const file = `${surface}__${role}__${palette}__w${String(width).padStart(4, "0")}.png`;
    const dimensions = await capturePage(page, `${SHOTS}/${file}`, { width, height }, ready);
    const url = new URL(page.url());
    const shot: Shot = { file, surface, role, theme: palette, width, height, ...dimensions, path: url.pathname + url.search + url.hash };
    await appendFile(`${SHOTS}/manifest.jsonl`, JSON.stringify(shot) + "\n");
  }
}

/** Clear before capturing, never merge. A run that leaves the previous run's
 *  PNGs in place builds a gallery mixing two builds with nothing on the page
 *  to say which is which — and the whole point of these images is that a
 *  person believes what they show. The manifest is appended to, so it would
 *  also double every stale row. */
export async function prepareOutput(): Promise<void> {
  await rm(SHOTS, { recursive: true, force: true });
  await mkdir(SHOTS, { recursive: true });
}

export async function recordOutcome(title: string, status: string): Promise<void> {
  await appendFile(`${SHOTS}/outcomes.jsonl`, JSON.stringify({ title, status }) + "\n");
}

/** The gallery is a local artifact, with no external requests or dependencies.
 * A failed/interrupted run is explicitly partial; the runner's result remains
 * the source for completion, and only a person can approve the pictures. */
export async function writeGallery(): Promise<void> {
  let source: string;
  try { source = await readFile(`${SHOTS}/manifest.jsonl`, "utf8"); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return; throw error; }
  const shots = source.trim().split("\n").filter(Boolean).map(line => JSON.parse(line) as Shot)
    .sort((a, b) => a.file.localeCompare(b.file));
  let outcomeSource = "";
  try { outcomeSource = await readFile(`${SHOTS}/outcomes.jsonl`, "utf8"); }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
  const outcomes = outcomeSource.trim().split("\n").filter(Boolean)
    .map(line => JSON.parse(line) as { title: string; status: string });
  const failures = outcomes.filter(outcome => outcome.status !== "passed");
  const escape = (value: string) => value.replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]!);
  await writeFile(`${SHOTS}/index.html`, `<!doctype html><html lang="en"><meta charset="utf-8"><title>AskOne screenshot sweep</title>
<style>body{font:16px system-ui;margin:24px;background:#eee;color:#222}header{position:sticky;top:0;background:#eee;padding:12px 0;z-index:1}input{font:inherit;padding:10px;width:min(90%,700px)}main{display:grid;grid-template-columns:repeat(auto-fill,minmax(320px,1fr));gap:16px}figure{margin:0;padding:12px;background:white}img{display:block;width:100%;height:280px;object-fit:contain;object-position:top}figcaption{overflow-wrap:anywhere;font-size:13px;margin-top:10px}small{display:block}</style>
<header><h1>AskOne screenshot sweep</h1><p>${shots.length} captures written. Check the Playwright result for missing or failed scenarios. These pictures are not an approval.</p>
<p>${outcomes.length} provisional capture-body outcomes recorded. Check the final Playwright result, including fixture teardown. ${failures.length ? `<strong>INCOMPLETE: ${failures.length} scenario(s) did not pass.</strong>` : "No capture-body failures recorded; a filtered or interrupted run may still be incomplete."}</p>
${failures.length ? `<details><summary>Scenarios to rerun</summary><ul>${failures.map(outcome => `<li>${escape(outcome.title)}: ${escape(outcome.status)}</li>`).join("")}</ul></details>` : ""}
<p>Widths: ${WIDTHS.join(", ")}. Both themes; roles are named on every file. Full-page images may exceed the viewport if the page overflows.</p><input aria-label="Filter captures" placeholder="Filter, e.g. closed moderator light w3840" oninput="const terms=this.value.toLowerCase().split(/\\s+/);document.querySelectorAll('figure').forEach(f=>f.hidden=!terms.every(t=>f.dataset.name.includes(t)))"></header><main>
${shots.map(shot => `<figure data-name="${escape(shot.file)}"><a href="${escape(shot.file)}"><img loading="lazy" src="${escape(shot.file)}" alt="${escape(shot.file)}"></a><figcaption>${escape(shot.file)}<small>Viewport ${shot.width} × ${shot.height}; document ${shot.documentWidth} × ${shot.documentHeight}${shot.documentWidth > shot.width ? " — horizontal overflow" : ""}</small><small>${escape(shot.path)}</small></figcaption></figure>`).join("\n")}
</main></html>`);
}
