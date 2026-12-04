#!/usr/bin/env node
/* Runs the ChatGPT plugin's review test cases through Codex, with AskOne's
   plugin endpoint attached as an MCP server, and checks which AskOne tool each
   prompt triggered.

   Codex is a stand-in for ChatGPT: it reads the same tool names, descriptions
   and annotations, but it is a different model with a coding agent's habits,
   so a pass here is evidence about the metadata, not a promise about ChatGPT.

   Usage (see README.md for the server it needs):
     node evals/chatgpt-plugin/run.mjs [--url http://localhost:3000/api/chatgpt/mcp] [--model <m>] [--only P1,N2]
*/
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const flag = (name, fallback) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : fallback; };
const url = flag("--url", "http://localhost:3000/api/chatgpt/mcp");
const model = flag("--model", "");
const only = flag("--only", "")?.split(",").filter(Boolean) ?? [];

const { cases } = JSON.parse(readFileSync(join(here, "cases.json"), "utf8"));
/* Codex is an npm shim (`codex.cmd` on Windows), which cannot be spawned
   without a shell; run its JavaScript entry with this Node instead. CODEX_JS
   overrides the global install's path. */
const entry = root => join(root, "@openai", "codex", "bin", "codex.js");
const candidates = [
  process.env.CODEX_JS,
  process.env.APPDATA && entry(join(process.env.APPDATA, "npm", "node_modules")), // npm's per-user prefix on Windows
  (() => { try { return entry(execFileSync("npm", ["root", "-g"], { encoding: "utf8", shell: process.platform === "win32" }).trim()); } catch { return null; } })(),
].filter(Boolean);
const codexJs = candidates.find(path => existsSync(path));
const codexCommand = codexJs ? [process.execPath, codexJs] : ["codex"];
// An empty working directory, so Codex has nothing to read or edit but the conversation.
const workdir = mkdtempSync(join(tmpdir(), "askone-eval-"));

function codex(prompt, resumeId) {
  const base = ["exec", "--json", "--skip-git-repo-check", "-s", "read-only",
    "-c", `mcp_servers.askone.url=${JSON.stringify(url)}`,
    "-c", `mcp_servers.askone.default_tools_approval_mode="approve"`,
    ...(model ? ["-m", model] : [])];
  // The prompt goes on stdin ("-"), never through a shell: on Windows the npm
  // shim needs one, and cmd.exe splits the prompt and runs anything after "&".
  const argv = resumeId ? [...base, "resume", resumeId, "-"] : [...base, "-"];
  const run = spawnSync(codexCommand[0], [...codexCommand.slice(1), ...argv], { cwd: workdir, input: prompt, encoding: "utf8", timeout: 300_000, maxBuffer: 64 * 1024 * 1024 });
  const events = (run.stdout ?? "").split("\n").map(line => { try { return JSON.parse(line); } catch { return null; } }).filter(Boolean);
  const thread = events.find(e => e.type === "thread.started")?.thread_id ?? null;
  const calls = events.filter(e => e.type === "item.completed" && e.item?.type === "mcp_tool_call")
    .map(e => ({ server: e.item.server, tool: e.item.tool, status: e.item.status, error: e.item.error?.message ?? null }));
  const reply = events.filter(e => e.type === "item.completed" && e.item?.type === "agent_message").map(e => e.item.text).join("\n\n");
  return { thread, calls, reply, exit: run.status, stderr: (run.error ? `spawn ${codexCommand.join(" ")}: ${run.error.message}
` : "") + (run.stderr ?? "").slice(-2000) };
}

const threads = {};
const results = [];
for (const testCase of cases) {
  if (only.length && !only.includes(testCase.id)) continue;
  const resume = testCase.after ? threads[testCase.after] : undefined;
  if (testCase.after && !resume) { results.push({ ...testCase, pass: false, note: `needs ${testCase.after} in the same run` }); continue; }
  process.stdout.write(`${testCase.id} ${testCase.prompt.slice(0, 60)}… `);
  const run = codex(testCase.prompt, resume);
  if (run.thread) threads[testCase.id] = run.thread;
  const askone = run.calls.filter(call => call.server === "askone");
  const tools = [...new Set(askone.map(call => call.tool))];
  const failedCall = askone.find(call => call.status !== "completed");
  const pass = testCase.expect.length === 0
    ? tools.length === 0
    : testCase.expect.every(tool => tools.includes(tool)) && !failedCall;
  console.log(pass ? "PASS" : "FAIL", tools.length ? `(${tools.join(", ")})` : "(no AskOne tool)");
  results.push({ ...testCase, pass, tools, calls: run.calls, reply: run.reply, exit: run.exit, stderr: pass ? "" : run.stderr });
}

const passed = results.filter(r => r.pass).length;
const stamp = new Date().toISOString().replace(/[:.]/g, "-");
mkdirSync(join(here, "results"), { recursive: true });
const report = [`# ChatGPT plugin cases through Codex — ${new Date().toISOString()}`, "",
  `Endpoint \`${url}\`${model ? `, model \`${model}\`` : ""}. **${passed} / ${results.length} passed.**`, "",
  ...results.flatMap(r => [`## ${r.id} — ${r.pass ? "PASS" : "FAIL"}`, "", `> ${r.prompt}`, "",
    `Expected: ${r.expect.length ? r.expect.join(", ") : "no AskOne tool"}. Called: ${r.tools?.length ? r.tools.join(", ") : "none"}.`,
    ...(r.note ? ["", r.note] : []),
    ...(r.calls?.some(c => c.error) ? ["", "Errors: " + r.calls.filter(c => c.error).map(c => `${c.tool}: ${c.error}`).join("; ")] : []),
    "", "Reply:", "", (r.reply || "(none)").split("\n").map(line => `    ${line}`).join("\n"),
    ...(r.stderr ? ["", "stderr tail:", "", r.stderr.split("\n").map(line => `    ${line}`).join("\n")] : []), ""])].join("\n");
const file = join(here, "results", `${stamp}.md`);
writeFileSync(file, report);
console.log(`\n${passed} / ${results.length} passed. Report: ${file}`);
process.exit(passed === results.length ? 0 : 1);
