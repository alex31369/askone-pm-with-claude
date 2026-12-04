import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";

/** Test-only, read-only PostgREST stand-in for the existing workspace/rooms
 * shell. No real database is contacted. The shipped app still verifies Clerk
 * and calls currentWorkspace; invoice operations use the shipped memory mock. */
const calls = [], rejected = [];
const database = createServer((req, res) => {
  const url = new URL(req.url, "http://127.0.0.1");
  calls.push({ method: req.method, path: url.pathname });
  receipt();
  if (!["GET", "HEAD"].includes(req.method)) { rejected.push({ method: req.method, path: url.pathname }); receipt(); res.writeHead(405); return res.end("Read-only browser fixture."); }
  res.setHeader("Content-Type", "application/json");
  res.setHeader("Content-Range", "*/0");
  if (url.pathname === "/rest/v1/workspaces") {
    const org = url.searchParams.get("clerk_org_id")?.replace(/^eq\./, "");
    const rows = org ? [{ id: createHash("md5").update(org).digest("hex").replace(/(.{8})(.{4})(.{4})(.{4})(.{12})/, "$1-$2-$3-$4-$5"), kind: "organization", clerk_org_id: org }] : [];
    return res.end(JSON.stringify(rows));
  }
  if (["/rest/v1/rooms", "/rest/v1/workspace_logos", "/rest/v1/api_tokens"].includes(url.pathname)) return res.end("[]");
  rejected.push({ method: req.method, path: url.pathname }); receipt(); res.writeHead(404); res.end("Unknown browser fixture read.");
});
await new Promise(resolve => database.listen(0, "127.0.0.1", resolve));
const childEnv = { ...process.env, SUPABASE_URL: `http://127.0.0.1:${database.address().port}`, SUPABASE_SECRET_KEY: "local_read_only_fixture_never_a_real_key", INVOICE_SERVICE_URL: "mock", INVOICE_SERVICE_KEY: "" };
const build = spawn(process.execPath, ["node_modules/next/dist/bin/next", "build"], { cwd: process.cwd(), stdio: "inherit", windowsHide: true, env: childEnv });
const built = await new Promise(resolve => build.on("exit", resolve));
if (built !== 0) { database.close(); process.exit(built ?? 1); }
const child = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "--port", process.env.E2E_PORT ?? "3301"], {
  cwd: process.cwd(), stdio: "inherit", windowsHide: true,
  env: childEnv,
});
function receipt() {
  mkdirSync(".screens/invoices-mock", { recursive: true });
  writeFileSync(".screens/invoices-mock/workspace-fixture.json", JSON.stringify({ database: "loopback read-only stand-in; no Supabase calls", calls, rejected }, null, 2));
}
process.on("SIGTERM", () => { receipt(); child.kill(); database.close(); });
process.on("SIGINT", () => { receipt(); child.kill(); database.close(); });
child.on("exit", code => { receipt(); database.close(); process.exitCode = code ?? 0; });
