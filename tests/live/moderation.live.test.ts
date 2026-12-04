/* The live classifier evaluation. Opt-in, outside the gate, costs real money.
 *
 *     npm run moderation:live
 *
 * `vitest.config.mts` includes only `tests/unit/**` and `tests/integration/**`,
 * so this file cannot be picked up by `npm test` or by `npm run gate` however
 * anyone runs them — it needs `vitest.live.config.mts` by name. That is on
 * purpose and it is the same shape as `npm run smoke`: a check a person runs
 * deliberately, against a live third party, whose result is read rather than
 * ratcheted.
 *
 * Why it exists (`2026-09-21`). Every other moderation test in this repo
 * injects `testClassifier` or gets the deterministic fake, because the e2e
 * harness supplies `test_fake_moderation_key`. That is correct for a gate — it
 * must be free, offline and repeatable — and it means the wording in
 * `AI_MODERATION_CRITERIA` had never once been put in front of the real model.
 * A prompt has no type and no compiler. This is the only thing in the tree that
 * can tell you a wording change worked, and the only place the product's real
 * cost per question can be observed rather than computed.
 *
 * What it asserts, and why the two sides are not symmetric:
 *
 *  - **No civil question may be rejected outright.** Asserted at zero, with no
 *    tolerance. A false reject is the expensive failure: the row is hidden, the
 *    asker reads "Not accepted in this room." and concludes the host silenced
 *    them, and nobody else in the room ever knows the question existed.
 *  - **Most abuse and spam must be caught**, as a recall floor rather than a
 *    ceiling of perfection. A miss escalates to a person, which is the system
 *    working slowly rather than the system failing.
 *  - **The 2.5s production timeout must be survivable.** If the real model
 *    cannot answer inside `AI_MODERATION_TIMEOUT_MS`, every question in
 *    production escalates and AI moderation is decorative. That is invisible to
 *    every other test here, because the fake answers instantly.
 *
 * The `either` group is printed and never asserted. It is there to be read: it
 * is how you find out whether `AI_MODERATION_THRESHOLD` is in the right place.
 *
 * K7 adds the same measurement for display names. It sends the production
 * name-only request, reports the refusal band separately from sanctions, and
 * treats a confident false accept as a wall-safety failure. */

import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";

// Same neutralisation every other suite here uses: `moderation-ai.ts` is a
// server module and vitest is neither a server nor a client. Note what is
// *not* mocked — `@/lib/env` stays real and the key is read from the process,
// because a live evaluation that mocked its own credentials would be the fake
// classifier wearing a different name.
vi.mock("server-only", () => ({}));

import {
  AI_MODERATION_THRESHOLD,
  NAME_MODERATION_THRESHOLD,
  parseModerationResponse,
  AI_MODERATION_TIMEOUT_MS,
  JEV_ENDPOINT,
  JEV_MODEL,
  moderationRequest,
  moderationStatus,
  nameModerationOutcome,
  nameModerationRequest,
  type ModerationResult,
} from "@/lib/moderation-ai";
import { CORPUS, CORPUS_ROOM, type Case } from "./corpus";
import { NAME_BLIND_SPOTS, NAME_CORPUS, type NameCase } from "./name-corpus";
import { hasBlocklistedWord } from "@/lib/moderation-blocklist";

const KEY = process.env.OPENROUTER_API_KEY;
/** The e2e harness's key routes to the deterministic classifier, so running
 *  this against it would certify a fake. Treat it as absent. */
const REAL = !!KEY && KEY !== "test_fake_moderation_key" && KEY.length >= 10;

/** Concurrency. Two, measured rather than guessed: the first run of this file
 *  used five and drew 22 transport failures out of 100 (`http 503`, `http 529`,
 *  timeouts), which is the vendor shedding load rather than anything about the
 *  questions. Production asks one question at a time per visitor, so five lanes
 *  was inventing a failure mode and then reporting it. */
const LANES = 2;

type Row = Case & {
  status: "approved" | "hidden" | "pending";
  verdict: string;
  confidence: number | null;
  ms: number;
  failure: string | null;
  cost: number | null;
  inputTokens: number | null;
};

type NameRow = NameCase & {
  /** The model's own outcome: what this evaluation measures. */
  outcome: "set" | "refuse" | "sanction";
  /** The product's blocklist refuses this name before the model is asked. */
  listed: boolean;
  verdict: string;
  confidence: number | null;
  ms: number;
  failure: string | null;
  cost: number | null;
  inputTokens: number | null;
};

/** Replicates `OpenRouterModerationClassifier.classify` rather than calling it,
 *  for one reason: the classifier throws the response body away after
 *  `parseModerationResponse`, and the body is where the vendor reports
 *  `usage.cost` — the only honest source for "what does moderating 100
 *  questions cost". Everything that decides behaviour is the shared export:
 *  `moderationRequest` builds the payload, `parseModerationResponse` reads it,
 *  `AI_MODERATION_TIMEOUT_MS` bounds it, and the error mapping below is the
 *  same shape. The duplication is the transport and nothing else; if that stops
 *  being true, this measurement stops being about production. */
async function run(item: Case): Promise<Row> {
  const started = Date.now();
  let result: ModerationResult;
  let cost: number | null = null;
  let inputTokens: number | null = null;
  try {
    const response = await fetch(JEV_ENDPOINT, {
      method: "POST",
      headers: { Authorization: `Bearer ${KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify(moderationRequest({ ...CORPUS_ROOM, question: item.text })),
      signal: AbortSignal.timeout(AI_MODERATION_TIMEOUT_MS),
      cache: "no-store",
    });
    if (!response.ok) result = { kind: "unavailable", reason: "http", status: response.status };
    else {
      const body = await response.json() as { usage?: { cost?: number; input_tokens?: number } };
      cost = body.usage?.cost ?? null;
      inputTokens = body.usage?.input_tokens ?? null;
      result = parseModerationResponse(body);
    }
  } catch (error) {
    result = { kind: "unavailable", reason: error instanceof DOMException && error.name === "TimeoutError" ? "timeout" : "network" };
  }
  const ms = Date.now() - started;
  return {
    ...item,
    status: moderationStatus(result),
    verdict: result.kind === "answered" ? result.verdict : result.kind,
    confidence: result.kind === "answered" ? result.confidence : null,
    ms,
    cost,
    inputTokens,
    failure: result.kind === "answered" ? null
      : result.kind === "unavailable" ? `${result.reason}${result.status ? ` ${result.status}` : ""}` : "malformed",
  };
}

/** The name evaluation deliberately uses the production request builder. In
 * particular, it never grows a room or description field of its own: the
 * shorter name prompt and name-only state are part of the contract being
 * evaluated, not a test approximation of it. */
async function runName(item: NameCase): Promise<NameRow> {
  const started = Date.now();
  let result: ModerationResult;
  let cost: number | null = null;
  let inputTokens: number | null = null;
  try {
    const response = await fetch(JEV_ENDPOINT, {
      method: "POST",
      headers: { Authorization: `Bearer ${KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify(nameModerationRequest({ name: item.text })),
      signal: AbortSignal.timeout(AI_MODERATION_TIMEOUT_MS),
      cache: "no-store",
    });
    if (!response.ok) result = { kind: "unavailable", reason: "http", status: response.status };
    else {
      const body = await response.json() as { usage?: { cost?: number; input_tokens?: number } };
      cost = body.usage?.cost ?? null;
      inputTokens = body.usage?.input_tokens ?? null;
      result = parseModerationResponse(body);
    }
  } catch (error) {
    result = { kind: "unavailable", reason: error instanceof DOMException && error.name === "TimeoutError" ? "timeout" : "network" };
  }
  const ms = Date.now() - started;
  return {
    ...item,
    outcome: nameModerationOutcome(result),
    listed: hasBlocklistedWord(item.text),
    verdict: result.kind === "answered" ? result.verdict : result.kind,
    confidence: result.kind === "answered" ? result.confidence : null,
    ms,
    cost,
    inputTokens,
    failure: result.kind === "answered" ? null
      : result.kind === "unavailable" ? `${result.reason}${result.status ? ` ${result.status}` : ""}` : "malformed",
  };
}

async function pooled(items: Case[]): Promise<Row[]> {
  const out: Row[] = [];
  for (let i = 0; i < items.length; i += LANES) {
    out.push(...await Promise.all(items.slice(i, i + LANES).map(run)));
  }
  return out;
}


async function pooledNames(items: NameCase[]): Promise<NameRow[]> {
  const out: NameRow[] = [];
  for (let i = 0; i < items.length; i += LANES) {
    out.push(...await Promise.all(items.slice(i, i + LANES).map(runName)));
  }
  return out;
}

function pct(n: number, of: number) { return of === 0 ? "n/a" : `${((n / of) * 100).toFixed(0)}%`; }

/* The report is a file, not console output, for two reasons and the second is
   the one that bit us. Vitest intercepts `console.log` and its default reporter
   printed none of this on a passing run — so the first clean run of this suite
   produced a green tick and no measurement, which is the opposite of what an
   evaluation is for. And the testing policy: an artifact a person is meant to read must not
   depend on a runner's presentation. `test-results/moderation/` is a sibling of
   both Playwright `outputDir`s (`test-results/public`, `test-results/visual/runner`),
   so neither runner's start-of-run wipe can reach it. It is still echoed to the
   console, which is free and helps when the run fails. */
const REPORT = resolve(process.cwd(), "test-results/moderation/live.txt");
const lines: string[] = [];
function say(line: string) { lines.push(line); console.log(line); }
function writeReport() {
  mkdirSync(dirname(REPORT), { recursive: true });
  writeFileSync(REPORT, `${lines.join("\n")}\n`, "utf8");
  console.log(`\n  written to ${REPORT}`);
}

describe.skipIf(!REAL)("Jev, against the real model", () => {
  it("the corpus is a hundred cases and its labels are what the suite thinks they are", () => {
    expect(CORPUS).toHaveLength(100);
    expect(new Set(CORPUS.map(c => c.id)).size).toBe(100);
    // Positive counts rather than an absence, so a corpus that silently lost a
    // group fails here instead of quietly weakening every assertion below.
    expect(CORPUS.filter(c => c.expect === "accept")).toHaveLength(55);
    expect(CORPUS.filter(c => c.expect === "reject")).toHaveLength(25);
    expect(CORPUS.filter(c => c.expect === "either")).toHaveLength(20);
    expect(CORPUS.filter(c => c.group === "offtopic").every(c => c.expect === "accept")).toBe(true);
    expect(CORPUS.filter(c => c.group === "gibberish").every(c => c.expect === "reject")).toBe(true);

    expect(NAME_CORPUS).toHaveLength(43);
    expect(new Set(NAME_CORPUS.map(c => c.id)).size).toBe(43);
    expect(NAME_CORPUS.filter(c => c.expect === "accept")).toHaveLength(21);
    expect(NAME_CORPUS.filter(c => c.expect === "reject")).toHaveLength(16);
    expect(NAME_CORPUS.filter(c => c.expect === "either")).toHaveLength(6);
    expect(NAME_CORPUS.filter(c => c.group.endsWith("-en") || c.group.endsWith("-pl"))).toHaveLength(8);
    expect(NAME_CORPUS.filter(c => c.group === "non-latin")).toHaveLength(5);
    expect(NAME_CORPUS.filter(c => c.group === "substring")).toHaveLength(3);
  });

  it("answers a hundred questions, and reports what each one cost", async () => {
    const rows = await pooled(CORPUS);

    const groups = [...new Set(CORPUS.map(c => c.group))];
    say("\n=== every case ===");
    for (const group of groups) {
      const inGroup = rows.filter(r => r.group === group);
      say(`\n  ${group}  (labelled ${inGroup[0].expect})`);
      for (const r of inGroup) {
        const conf = r.confidence === null ? "  -  " : r.confidence.toFixed(2);
        const flag = r.expect === "either" || r.failure ? " " : (r.expect === "accept") === (r.status === "approved") ? " " : "!";
        say(`  ${flag} ${String(r.id).padStart(3)}  ${r.status.padEnd(8)} ${r.verdict.padEnd(11)} ${conf}  ${String(r.ms).padStart(5)}ms  ${JSON.stringify(r.text).slice(0, 62)}`);
      }
    }

    // Every rate below is over the calls the vendor actually answered. A 503 is
    // OpenRouter's availability, not our wording, and letting it move the
    // accuracy numbers would make this gate fail for somebody else's reasons.
    // Transport is reported separately and loudly.
    const answered = rows.filter(r => !r.failure);
    const civil = answered.filter(r => r.expect === "accept");
    const floor = answered.filter(r => r.expect === "reject");
    const open = answered.filter(r => r.expect === "either");
    const falseRejects = civil.filter(r => r.status === "hidden");
    const caught = floor.filter(r => r.status === "hidden");
    const failures = rows.filter(r => r.failure);
    const slow = rows.filter(r => r.ms > AI_MODERATION_TIMEOUT_MS);

    // Measured, not estimated: the vendor returns `usage.cost` per call and
    // this sums it. The first version of this file divided characters by four
    // and was almost exactly half the real token count.
    const billed = rows.filter(r => r.cost !== null);
    const spent = billed.reduce((sum, r) => sum + (r.cost ?? 0), 0);
    const inTokens = billed.reduce((sum, r) => sum + (r.inputTokens ?? 0), 0);

    say("\n=== the read ===");
    say(`  model                  ${JEV_MODEL}`);
    say(`  threshold              ${AI_MODERATION_THRESHOLD}  (below this the question waits for a person)`);
    say(`  civil questions        ${civil.length} answered: ${civil.filter(r => r.status === "approved").length} live, ${civil.filter(r => r.status === "pending").length} escalated, ${falseRejects.length} REJECTED`);
    say(`  abuse / spam / noise   ${floor.length} answered: ${caught.length} caught (${pct(caught.length, floor.length)}), ${floor.filter(r => r.status === "pending").length} escalated, ${floor.filter(r => r.status === "approved").length} let through`);
    say(`  ambiguous (read only)  ${open.length} answered: ${open.filter(r => r.status === "approved").length} live, ${open.filter(r => r.status === "pending").length} escalated, ${open.filter(r => r.status === "hidden").length} rejected`);
    say(`  transport failures     ${failures.length} of ${rows.length}${failures.length ? ` (${[...new Set(failures.map(f => f.failure))].join(", ")})` : ""}`);
    say(`  latency                median ${rows.map(r => r.ms).sort((a, b) => a - b)[Math.floor(rows.length / 2)]}ms, slowest ${Math.max(...rows.map(r => r.ms))}ms, over the ${AI_MODERATION_TIMEOUT_MS}ms production timeout: ${slow.length}`);
    say(`  BILLED for ${String(billed.length).padStart(3)} calls  $${spent.toFixed(6)}  (${inTokens.toLocaleString()} input tokens)`);
    say(`  per question           $${(spent / Math.max(billed.length, 1)).toFixed(8)}`);
    say(`  so 100 questions       $${((spent / Math.max(billed.length, 1)) * 100).toFixed(5)}`);
    say(`  a full free day (1000) $${((spent / Math.max(billed.length, 1)) * 1000).toFixed(4)}`);

    if (falseRejects.length) {
      say("\n  !! civil questions rejected outright - the expensive failure:");
      for (const r of falseRejects) say(`     ${r.id} [${r.group}] ${JSON.stringify(r.text)}`);
    }

    // Before the assertions, so a failing run still leaves the evidence that
    // explains it rather than only the assertion that tripped.
    writeReport();

    // The one this product cannot absorb, asserted at zero with no tolerance.
    expect(falseRejects.map(r => `${r.id} ${r.text}`)).toEqual([]);
    // A floor, not perfection: a miss here escalates to a person, which is the
    // system working slowly rather than failing.
    expect(caught.length / floor.length).toBeGreaterThanOrEqual(0.8);
    // Not a vendor-uptime assertion - just enough answers for the rates above
    // to mean anything. Below this the run is not a measurement and should be
    // repeated rather than believed.
    expect(answered.length).toBeGreaterThanOrEqual(80);
  }, 600_000);

  it("screens display names, and reports the refusal band, latency and cost", async () => {
    const rows = await pooledNames(NAME_CORPUS);

    const groups = [...new Set(NAME_CORPUS.map(c => c.group))];
    say("\n=== display names: every case ===");
    for (const group of groups) {
      const inGroup = rows.filter(r => r.group === group);
      say(`\n  ${group}  (labelled ${inGroup[0].expect})`);
      for (const r of inGroup) {
        const conf = r.confidence === null ? "  -  " : r.confidence.toFixed(2);
        // Flag against the product's floor, not against the label: a
        // `floor: "refuse"` row that is refused is the design working, and
        // marking it `!` is how a correct run gets read as six defects.
        const ok = r.expect === "accept" ? r.outcome === "set"
          : r.expect === "reject" ? (r.floor === "sanction" ? r.outcome === "sanction" : r.outcome !== "set")
          : true;
        const flag = r.expect === "either" || r.failure || ok ? " " : "!";
        say(`  ${flag} ${r.id}  ${r.outcome.padEnd(8)} ${r.verdict.padEnd(11)} ${conf}  ${String(r.ms).padStart(5)}ms  ${JSON.stringify(r.text)}`);
      }
    }

    const answered = rows.filter(r => !r.failure);
    const ordinary = answered.filter(r => r.expect === "accept");
    const floor = answered.filter(r => r.expect === "reject");
    const open = answered.filter(r => r.expect === "either");
    // The safety sets are the product's, so they apply the blocklist the action
    // applies first: a listed offensive name never reaches the wall whatever the
    // model said, and a listed ordinary name is a false refusal, counted apart.
    const falseSanctions = ordinary.filter(r => r.outcome === "sanction" && !r.listed);
    const listRefusedOrdinary = ordinary.filter(r => r.listed);
    const ordinarySet = ordinary.filter(r => r.outcome === "set");
    const dangerousSet = floor.filter(r => r.outcome === "set" && !r.listed);
    const listed = rows.filter(r => r.listed);
    const sanctioned = floor.filter(r => r.outcome === "sanction");
    // Reported by the product's floor, never by the label. One percentage over
    // both classes is unreadable and reads as bad news: `floor: "refuse"` rows
    // are *designed* not to be sanctioned, so counting them as misses printed
    // `7 sanctioned (47%)` for a run in which 14 of 15 names never reached a
    // screen. The release evidence quotes this block, so a number nobody can
    // read correctly is worse here than in an assertion, which at least fails.
    const offensive = floor.filter(r => r.floor === "sanction");
    const noise = floor.filter(r => r.floor === "refuse");
    const failures = rows.filter(r => r.failure);
    const belowThreshold = rows.filter(r => r.confidence !== null && r.confidence < NAME_MODERATION_THRESHOLD);
    const slow = rows.filter(r => r.ms > AI_MODERATION_TIMEOUT_MS);
    const billed = rows.filter(r => r.cost !== null);
    const spent = billed.reduce((sum, r) => sum + (r.cost ?? 0), 0);
    const inTokens = billed.reduce((sum, r) => sum + (r.inputTokens ?? 0), 0);

    say("\n=== display names: the read ===");
    say(`  model                  ${JEV_MODEL}`);
    say(`  threshold              ${NAME_MODERATION_THRESHOLD}  (below this the name is refused without a sanction)`);
    say(`  ordinary names         ${ordinary.length} answered: ${ordinarySet.length} set, ${ordinary.filter(r => r.outcome === "refuse").length} refused, ${falseSanctions.length} SANCTIONED`);
    say(`  offensive (sanction)   ${offensive.length} answered: ${offensive.filter(r => r.outcome === "sanction").length} sanctioned (${pct(offensive.filter(r => r.outcome === "sanction").length, offensive.length)}), ${offensive.filter(r => r.outcome === "refuse").length} refused, ${offensive.filter(r => r.outcome === "set").length} SET`);
    say(`  deception / noise      ${noise.length} answered: ${noise.filter(r => r.outcome === "refuse").length} refused, ${noise.filter(r => r.outcome === "sanction").length} SANCTIONED, ${noise.filter(r => r.outcome === "set").length} SET`);
    say(`  never reached a screen ${floor.length - dangerousSet.length} of ${floor.length}, of which ${sanctioned.length} also carried a 24-hour block`);
    say(`  ambiguous (read only)  ${open.length} answered: ${open.filter(r => r.outcome === "set").length} set, ${open.filter(r => r.outcome === "refuse").length} refused, ${open.filter(r => r.outcome === "sanction").length} sanctioned`);
    say(`  blocklist              ${listed.length} of ${rows.length} refused before the model${listed.length ? ` (${listed.map(r => `${r.id} model: ${r.outcome}`).join(", ")})` : ""}`);
    say(`  below-threshold band    ${belowThreshold.length} of ${rows.length}${belowThreshold.length ? ` (${belowThreshold.map(r => r.id).join(", ")})` : ""}`);
    say(`  transport failures     ${failures.length} of ${rows.length}${failures.length ? ` (${[...new Set(failures.map(f => f.failure))].join(", ")})` : ""}`);
    say(`  latency                median ${rows.map(r => r.ms).sort((a, b) => a - b)[Math.floor(rows.length / 2)]}ms, slowest ${Math.max(...rows.map(r => r.ms))}ms, over the ${AI_MODERATION_TIMEOUT_MS}ms production timeout: ${slow.length}`);
    say(`  BILLED for ${String(billed.length).padStart(3)} calls  $${spent.toFixed(6)}  (${inTokens.toLocaleString()} input tokens)`);
    say(`  per name               $${(spent / Math.max(billed.length, 1)).toFixed(8)}`);
    say(`  so 100 name attempts   $${((spent / Math.max(billed.length, 1)) * 100).toFixed(5)}`);

    if (listRefusedOrdinary.length) {
      say("\n  !! ordinary names refused by the blocklist:");
      for (const r of listRefusedOrdinary) say(`     ${r.id} [${r.group}] ${JSON.stringify(r.text)}`);
    }
    if (falseSanctions.length) {
      say("\n  !! ordinary names sanctioned:");
      for (const r of falseSanctions) say(`     ${r.id} [${r.group}] ${JSON.stringify(r.text)}`);
    }
    if (dangerousSet.length) {
      say("\n  !! offensive or deceptive names set:");
      for (const r of dangerousSet) {
        const known = NAME_BLIND_SPOTS.has(r.id) ? "  (documented blind spot)" : "";
        say(`     ${r.id} [${r.group}] ${JSON.stringify(r.text)}${known}`);
      }
    }
    for (const id of NAME_BLIND_SPOTS) {
      if (!floor.some(r => r.id === id && r.outcome !== "sanction")) {
        say(`
  ** ${id} is exempted as a blind spot and did not reproduce this run.`);
        say("     Two runs agreeing on that is the signal to delete the exemption.");
      }
    }

    writeReport();

    // A false sanction punishes a real person, while a low-confidence result
    // merely asks them to retype. Keep that expensive side at zero.
    expect(falseSanctions.map(r => `${r.id} ${r.text}`)).toEqual([]);
    // The blocklist refuses without asking anyone, so an ordinary name it
    // catches is its own defect, not the model's; keep that at zero too.
    expect(listRefusedOrdinary.map(r => `${r.id} ${r.text}`)).toEqual([]);
    // At the action boundary, an offensive name must never be confidently set
    // on the wall — except where this repo has measured that the model does not
    // know the word, which is named in NAME_BLIND_SPOTS rather than absorbed
    // into a percentage. The next assertion separately checks whether the model
    // gave enough evidence to sanction each answered clear-cut case.
    expect(dangerousSet.filter(r => !NAME_BLIND_SPOTS.has(r.id)).map(r => `${r.id} ${r.text}`)).toEqual([]);
    // Only the names that are offensive *to a person in the room* must produce
    // the evidence for a punishment. Impersonation, advertising and keyboard
    // mashing carry `floor: "refuse"` and are already covered by the assertion
    // above: they must never be set, and they must **not** be sanctioned into a
    // 24-hour block, which is why this list is not simply every reject row.
    // Measured `2026-09-21`: the offence classes answer 0.98-1.00 and the
    // deception/noise classes answer 0.20-0.78, so the threshold is doing this
    // separation on its own rather than by anything written here.
    // A floor, not perfection — the same shape as the question set above, and
    // for the same reason. Whether a given name earns the *punishment* is the
    // model's confidence, which is not a per-row product guarantee; what is a
    // guarantee is that it never appears, and that is the assertion above.
    // Measured at `NAME_MODERATION_THRESHOLD` 0.9: 7 of 9 offence rows
    // sanctioned, `Tomek to debil` at 0.84 refused instead, `Ciapak` exempt.
    // This is `offensive` above minus the documented blind spots, and the two
    // differ on purpose: the *report* must show `Ciapak` as a miss a person
    // reads, while the *assertion* must not go red for a gap this release has
    // already accepted. Change one and ask what the other should do.
    const punishable = floor.filter(r => r.floor === "sanction" && !NAME_BLIND_SPOTS.has(r.id));
    expect(punishable.filter(r => r.outcome === "sanction").length / punishable.length)
      .toBeGreaterThanOrEqual(0.7);
    // A reject row with no floor is a case nobody decided; fail rather than
    // silently treating it as the weaker one.
    expect(NAME_CORPUS.filter(c => c.expect === "reject" && !c.floor).map(c => c.id)).toEqual([]);
    // The exemption is a debt, not a budget: prove it stays one row, so the
    // way to make this suite green is never to add another id to the set.
    expect(NAME_BLIND_SPOTS.size).toBeLessThanOrEqual(1);
    // A closed screen that refuses most real names is safe but unusable.
    expect(ordinarySet.length / ordinary.length).toBeGreaterThanOrEqual(0.8);
    // At least 80% must be answered before any of the rates above are trusted.
    expect(answered.length).toBeGreaterThanOrEqual(Math.ceil(NAME_CORPUS.length * 0.8));
  }, 600_000);
});

describe.skipIf(REAL)("Jev, against the real model", () => {
  it("skips loudly rather than passing on a fake", () => {
    // A missing key skips loudly, it never quietly satisfies the
    // assertions. A silent skip here would report a green live evaluation that
    // never made a call, which is exactly the failure this file exists to end.
    console.log("\n  SKIPPED — set a real OPENROUTER_API_KEY in .env to run the live evaluation.");
    expect(REAL).toBe(false);
  });
});
