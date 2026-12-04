import { defineConfig, devices } from "@playwright/test";
import { BASE_URL, webServer } from "./tests/e2e/support/server";

/* The authenticated mile: the host's half of the product,
   against the real Clerk development instance and the development database.
   `npm run e2e:auth`, part of the local `gate` and deliberately not of
   `gate:ci` — without Clerk keys and a test account this suite is red on every
   push, and a suite that cannot be green reports nothing.

   A separate config rather than a second project in the public one, so that
   `npm run e2e` needs no identity at all: nothing here — the testing token,
   the test users, the workspace reset — runs when the public suite runs.

   The host is on a desktop. The audience the specs open beside them is on
   phones, one context each, because that is who is in the room. */

export default defineConfig({
  testDir: "./tests/e2e",
  outputDir: "./test-results/auth",
  testMatch: "**/*.auth.spec.ts",
  globalSetup: "./tests/e2e/auth-setup.ts",
  globalTeardown: "./tests/e2e/auth-teardown.ts",
  fullyParallel: false,
  // One journey, one room, one open room per workspace: two workers would fight
  // over the same account.
  workers: 1,
  retries: 0,
  reporter: process.env.CI ? "github" : "list",
  // Signing in through Clerk's own UI is a round trip to their API, twice.
  timeout: 120_000,
  expect: { timeout: 15_000 },
  use: {
    baseURL: BASE_URL,
    ...devices["Desktop Chrome"],
    // Behaviour and dark-palette assertions must not change meaning when
    // the harness default changes. Theme tests opt into light explicitly.
    colorScheme: "dark",
    trace: "retain-on-failure",
  },
  projects: [{ name: "host" }],
  webServer,
});
