import { defineConfig, devices } from "@playwright/test";
import { BASE_URL, webServer } from "./tests/e2e/support/server";

/* The visual capture harness.
   `npm run visual` — deliberately **not** part of `gate`.

   It asserts almost nothing. Its job is to put every state the checklist names
   in front of a person as a PNG, because a DOM assertion cannot see a layout
   and the states that go wrong are the ones nobody opens:
   the empty one, the closed one, the one whose results are still private.

   It signs in, so it shares the authenticated suite's global setup and its
   accounts. The viewport is set per capture rather than per project — the same
   screen at 390 and at 1280 is two captures, not two runs. */

export default defineConfig({
  testDir: "./tests/visual",
  // Playwright empties outputDir at the start of every run, so it must not be
  // an ancestor of the captures. It was: both specs write PNGs under
  // test-results/visual/shots, so re-running a single test deleted the whole
  // gallery — 2,420 sweep images lost to one `capture.spec.ts` re-run on
  // 2026-09-17. Traces go in a sibling the cleaner is welcome to.
  outputDir: "./test-results/visual/runner",
  globalSetup: "./tests/e2e/auth-setup.ts",
  globalTeardown: "./tests/e2e/auth-teardown.ts",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: "list",
  timeout: 240_000,
  expect: { timeout: 15_000 },
  use: {
    baseURL: BASE_URL, ...devices["Desktop Chrome"], trace: "retain-on-failure",
    // These captures and behaviour suites exercise the dark set. Do not let
    // the harness default silently change their meaning; light is explicit.
    colorScheme: "dark",
  },
  projects: [{ name: "visual" }],
  webServer,
});
