import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

/* What the e2e harness makes real: a room in the development project, and a
   browser. What it fakes: the host — nobody signs in to seed the room, because
   the journey under test never involves one.

   It talks to PostgREST with `fetch` rather than through `supabase-js`: the
   Playwright runner loads these files as CommonJS, and the client is ESM only.
   Nothing else in the repo may do this — the app has one database client. */

// Resolved from the repository root: the Playwright runner loads this file as
// CommonJS, where `import.meta` does not exist.
const SEED_FILE = resolve(process.cwd(), "tests/e2e/.seed.json");

export type Seed = {
  workspaceId: string;
  code: string;
  question: string;
  /** A room that was closed before the run — participation off, reading on. */
  closedCode: string;
  closedQuestion: string;
  /** An **organization** workspace and one moderated room in it: questions land
   *  `pending` there, which is the half of moderation a participant can see
   *  without anybody signing in. */
  orgWorkspaceId: string;
  moderatedCode: string;
  /** A question already through moderation, so the queue is not empty, and one
   *  still waiting, which no visitor may see. */
  moderatedApproved: string;
  moderatedPending: string;
};

type Row = Record<string, unknown>;

function config(): { url: string; key: string } {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SECRET_KEY;
  if (!url || !key) {
    throw new Error("e2e needs SUPABASE_URL and SUPABASE_SECRET_KEY — see .env.example");
  }
  return { url, key };
}

async function call(path: string, init: RequestInit): Promise<Row[]> {
  const { url, key } = config();
  const response = await fetch(`${url}/rest/v1/${path}`, {
    ...init,
    headers: {
      apikey: key,
      Authorization: `Bearer ${key}`,
      "Content-Type": "application/json",
      Prefer: "return=representation",
      ...(init.headers ?? {}),
    },
  });

  const text = await response.text();
  if (!response.ok) throw new Error(`${init.method} ${path} → ${response.status} ${text}`);
  if (!text) return [];

  const body = JSON.parse(text) as Row[] | Row;
  return Array.isArray(body) ? body : [body];
}

export function insert(table: string, row: Row | Row[]): Promise<Row[]> {
  return call(table, { method: "POST", body: JSON.stringify(row) });
}

export function rpc(name: string, args: Row): Promise<Row[]> {
  return call(`rpc/${name}`, { method: "POST", body: JSON.stringify(args) });
}

export function select(table: string, filter: string): Promise<Row[]> {
  return call(`${table}?${filter}`, { method: "GET" });
}

export function remove(table: string, filter: string): Promise<Row[]> {
  return call(`${table}?${filter}`, { method: "DELETE" });
}

export function writeSeed(seed: Seed): void {
  writeFileSync(SEED_FILE, JSON.stringify(seed, null, 2));
}

export function readSeed(): Seed {
  return JSON.parse(readFileSync(SEED_FILE, "utf8")) as Seed;
}

export function update(table: string, filter: string, row: Row): Promise<Row[]> {
  return call(`${table}?${filter}`, { method: "PATCH", body: JSON.stringify(row) });
}
