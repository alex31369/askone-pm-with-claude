#!/usr/bin/env node
/* Proves the flood limits on a deployed site. Plain Node, no
   toolchain, no secrets.

     npm run smoke -- https://askone.org              the host rule (60/min)
     npm run smoke -- https://askone.org --audience   the audience rule (600/min)

   What it does: floods one surface with POSTs until the edge answers 429, and
   while refused checks that GETs and the *other* surface still go through.
   Write-free: a POST with no action id makes Next render a page, nothing else.
   It refuses your own IP on that surface for up to a minute — run it last, and
   never from a venue's network during a session. Exits non-zero on any miss. */

const args = process.argv.slice(2);
const base = args.find((a) => /^https?:\/\//.test(a));
const audience = args.includes("--audience");
if (!base) {
  console.error("usage: npm run smoke -- https://<deployed-host> [--audience]");
  process.exit(2);
}

const surface = audience
  ? { name: "audience", path: "/r/zzzzzz", limit: 600, other: "/rooms/zzzzzz", concurrency: 8 }
  : { name: "host", path: "/rooms/zzzzzz", limit: 60, other: "/r/zzzzzz", concurrency: 4 };

const url = (p) => new URL(p, base).href;
async function status(method, path) {
  const res = await fetch(url(path), {
    method,
    redirect: "manual",
    body: method === "POST" ? "" : undefined,
    headers: { "user-agent": "askone-smoke (tests/smoke/post-limit.smoke.mjs)" },
  });
  await res.arrayBuffer();
  return res.status;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const misses = [];
const expect = (label, got, ok) => {
  console.log(`${ok ? "ok  " : "MISS"}  ${label} → ${got}`);
  if (!ok) misses.push(label);
};

/* 1. Alive, and the baseline for "GETs are free". */
expect("GET /health", await status("GET", "/health"), (await status("GET", "/health")) === 200);

/* 2. Flood the surface: `limit` + 60 requests, a few at a time so the whole
   burst lands inside one sixty-second window, then probe once a second for up
   to twenty seconds more — enforcement can lag by ten. */
const max = surface.limit + 60;
const statuses = [];
let next = 0;
let first429 = -1;
async function worker() {
  while (next < max && first429 === -1) {
    const n = next++;
    const s = await status("POST", surface.path);
    statuses[n] = s;
    if (s === 429 && (first429 === -1 || n < first429)) first429 = n;
  }
}
const started = Date.now();
await Promise.all(Array.from({ length: surface.concurrency }, worker));
for (let i = 0; first429 === -1 && i < 20; i++) {
  await sleep(1000);
  const s = await status("POST", surface.path);
  statuses.push(s);
  if (s === 429) first429 = statuses.length - 1;
}
const seconds = ((Date.now() - started) / 1000).toFixed(1);
const refused = statuses.filter((s) => s === 429).length;
const early = statuses.slice(0, surface.limit - 10);
console.log(
  `      POST ${surface.path} ×${statuses.length} in ${seconds}s — first 429 at #${first429 + 1}, ${refused} refused, others: ${[...new Set(statuses.filter((s) => s !== 429))].join("/") || "none"}`,
);
expect(`no 429 among the first ${early.length} POSTs on ${surface.name}`, early.filter((s) => s === 429).length, early.every((s) => s !== 429));
expect(`a 429 on ${surface.name} by the end`, first429 + 1, first429 !== -1);

/* 3. While refused: GETs still answer, and the other surface is another rule. */
if (first429 !== -1) {
  const health = await status("GET", "/health");
  expect("GET /health while refused (GETs do not count)", health, health === 200);
  const other = await status("POST", surface.other);
  expect(`POST ${surface.other} while refused (a different rule)`, other, other !== 429);
}

console.log(misses.length ? `\nFAIL — ${misses.length} miss(es)` : "\nPASS");
process.exit(misses.length ? 1 : 0);
