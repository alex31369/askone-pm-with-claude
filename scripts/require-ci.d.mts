export type WorkflowRun = { id: number; run_attempt?: number; head_sha: string; event: string; path: string; status: string; conclusion: string | null };
export function successfulRun(run: WorkflowRun, sha: string): boolean;
export function requireCI(options: { sha?: string; token?: string; fetcher?: typeof fetch; sleep?: (ms: number) => Promise<void>; attempts?: number }): Promise<void>;
