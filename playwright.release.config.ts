import { defineConfig, devices } from "@playwright/test";
import { BASE_URL, webServer } from "./tests/e2e/support/server";

/* The bounded release camera: exactly the 32 rows in release.spec.ts, once
   each. It has its own config so `npm run visual:release` cannot start either
   of the legacy visual suites.

   It signs in, so it shares the authenticated suite's global setup and the
   exact webServer object (including its env). A server started by hand is not
   evidence for the server configuration the suite declares. */

export default defineConfig({
  testDir: "./tests/visual",
  testMatch: "release.spec.ts",
  // Playwright empties outputDir at the start of every run. It must be a
  // sibling of, never an ancestor of, test-results/visual/release: the old
  // layout let one runner cleanup delete a 2,420-image human gallery.
  outputDir: "./test-results/visual/release-runner",
  globalSetup: "./tests/e2e/auth-setup.ts",
  globalTeardown: "./tests/e2e/auth-teardown.ts",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: "list",
  timeout: 240_000,
  expect: { timeout: 30_000 },
  use: {
    baseURL: BASE_URL,
    ...devices["Desktop Chrome"],
    trace: "retain-on-failure",
    colorScheme: "dark",
  },
  projects: [{ name: "visual-release" }],
  // The landing rows photograph the demo room's QR, and the server reads the
  // demo code once at start; release.spec.ts seeds the room with this code.
  webServer: { ...webServer, env: { ...webServer.env, DEMO_ROOM_CODE: "RELDEM" } },
});
