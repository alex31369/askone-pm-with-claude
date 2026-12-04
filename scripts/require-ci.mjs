import { pathToFileURL } from "node:url";

/** Netlify must see this revision's complete trusted workflow, never a branch's latest green SHA. */
export function successfulRun(run, sha) {
  return run.head_sha === sha && run.event === "push" && run.path === ".github/workflows/gate.yml"
    && run.status === "completed" && run.conclusion === "success";
}
export async function requireCI({ sha, token, fetcher = fetch, sleep = ms => new Promise(resolve => setTimeout(resolve, ms)), attempts = 126 }) {
  if (!/^[0-9a-f]{40}$/.test(sha ?? "")) throw new Error("COMMIT_REF must identify the exact deployment revision.");
  if (!token?.trim()) throw new Error("GITHUB_GATE_TOKEN with Actions read access is required to verify the release gate.");
  const url = `https://api.github.com/repos/phuryn/fde-template/actions/workflows/gate.yml/runs?event=push&head_sha=${sha}&per_page=30`;
  for (let attempt = 0; attempt < attempts; attempt++) {
    const response = await fetcher(url, { headers: { Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28", Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(15_000) });
    if (!response.ok) throw new Error(`Cannot verify the release gate (GitHub HTTP ${response.status}). Configure GITHUB_GATE_TOKEN with Actions read access if this repository is private.`);
    const { workflow_runs: runs } = await response.json();
    // The most recent run/attempt is authoritative: an older success must not
    // hide a newer failed rerun of the same revision. A rerun keeps its run id
    // and bumps `run_attempt` and `run_started_at`, so ordering by id alone
    // would let a higher-numbered earlier success mask a failed rerun below it.
    const startedAt = run => Date.parse(run.run_started_at ?? run.updated_at ?? run.created_at ?? "") || 0;
    const matching = (runs ?? []).filter(run => run.head_sha === sha && run.event === "push" && run.path === ".github/workflows/gate.yml")
      .sort((a, b) => startedAt(b) - startedAt(a) || b.run_attempt - a.run_attempt || b.id - a.id);
    const latest = matching[0];
    if (latest && successfulRun(latest, sha)) { console.log(`Release gate passed for ${sha}.`); return; }
    if (latest?.status === "completed") throw new Error(`Release gate refused deployment: ${latest.conclusion}.`);
    if (attempt + 1 < attempts) { console.log("Waiting for this revision's release gate..."); await sleep(10_000); }
  }
  throw new Error("Release gate missing or unfinished. Deployment refused.");
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await requireCI({ sha: process.env.COMMIT_REF, token: process.env.GITHUB_GATE_TOKEN });
}
