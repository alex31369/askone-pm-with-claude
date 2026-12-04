import { describe, expect, it } from "vitest";
import { requireCI } from "../../scripts/require-ci.mjs";
const sha = "a".repeat(40);
const green = { id: 1, head_sha: sha, event: "push", path: ".github/workflows/gate.yml", status: "completed", conclusion: "success" };
const check = (runs: object[]) => requireCI({ sha, token: "test-gate-token", attempts: 1, fetcher: async () => new Response(JSON.stringify({ workflow_runs: runs })) });
describe("Netlify release gate", () => {
  it("refuses missing credentials before making any network request", async () => {
    let requested = false;
    await expect(requireCI({ sha, fetcher: async () => { requested = true; return new Response(); } })).rejects.toThrow("GITHUB_GATE_TOKEN");
    expect(requested).toBe(false);
  });
  it("accepts only a successful workflow for this revision", async () => { await expect(check([green])).resolves.toBeUndefined(); });
  it("rejects a green run for another SHA or workflow", async () => {
    await expect(check([{ ...green, head_sha: "b".repeat(40) }])).rejects.toThrow();
    await expect(check([{ ...green, path: ".github/workflows/unrelated.yml" }])).rejects.toThrow();
  });
  it("rejects skipped/failed/missing and an older success followed by failure", async () => {
    for (const conclusion of ["failure", "skipped", "cancelled"]) await expect(check([{ ...green, conclusion }])).rejects.toThrow();
    await expect(check([])).rejects.toThrow();
    await expect(check([green, { ...green, id: 2, conclusion: "failure" }])).rejects.toThrow();
  });
  // A rerun keeps its run id and bumps `run_attempt`/`run_started_at`, so the
  // newest attempt is not the highest id. Ordering by id alone let a
  // higher-numbered earlier success mask a failed rerun beneath it.
  it("rejects a failed rerun of a lower-numbered run", async () => {
    const earlier = { ...green, id: 9, run_attempt: 1, run_started_at: "2026-09-16T10:00:00Z" };
    const failedRerun = { ...green, id: 4, run_attempt: 2, run_started_at: "2026-09-16T11:00:00Z", conclusion: "failure" };
    await expect(check([earlier, failedRerun])).rejects.toThrow("refused deployment");
  });
  it("accepts a successful rerun of a lower-numbered run", async () => {
    const earlierFailure = { ...green, id: 9, run_attempt: 1, run_started_at: "2026-09-16T10:00:00Z", conclusion: "failure" };
    const goodRerun = { ...green, id: 4, run_attempt: 2, run_started_at: "2026-09-16T11:00:00Z" };
    await expect(check([earlierFailure, goodRerun])).resolves.toBeUndefined();
  });
});
