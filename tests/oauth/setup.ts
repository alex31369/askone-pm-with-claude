import "../../scripts/check-test-env.mjs";
import { clerkSetup } from "@clerk/testing/playwright";
import { testEmails, verificationCode } from "../e2e/support/host";
import { BASE_URL, webServer } from "../e2e/support/server";
import { fork } from "node:child_process";

export default async function setup() {
  testEmails(); verificationCode();
  // Same global-before-workers setup as e2e:auth; signInAsHost attaches it.
  await clerkSetup();
  const running = await fetch(`${BASE_URL}/health`, { signal: AbortSignal.timeout(2000) })
    .then(response => response.ok).catch(() => false);
  if (running) return;
  Object.assign(process.env, webServer.env, { NEXT_DIST_DIR: process.env.NEXT_DIST_DIR ?? ".next-oauth" });
  // Own this guarded Next child over IPC, so teardown does not depend on
  // external process-tree permissions (Playwright uses taskkill /T on Windows).
  const server = fork("scripts/oauth-acceptance-server.mjs", [], { execArgv: [],
    stdio: ["ignore", "inherit", "inherit", "ipc"] });
  await new Promise<void>((resolve, reject) => {
    const timeout = setTimeout(() => { server.disconnect(); reject(new Error("Local OAuth server startup timed out")); }, 90_000);
    server.once("error", error => { clearTimeout(timeout); reject(error); });
    server.once("exit", code => { clearTimeout(timeout); reject(new Error(`Local OAuth server exited (${code})`)); });
    server.once("message", message => { if (message === "ready") { clearTimeout(timeout); resolve(); } });
  });
  return async () => {
    await new Promise<void>(resolve => {
      if (server.exitCode !== null) { resolve(); return; }
      server.once("exit", () => resolve()); server.send("shutdown");
    });
  };
}
