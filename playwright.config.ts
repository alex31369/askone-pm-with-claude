import { defineConfig, devices } from "@playwright/test";
import { BASE_URL, webServer } from "./tests/e2e/support/server";

/* The public journey, end to end, on a phone. It needs no
   secret a stranger would not have: the room is seeded through the server's own
   key before the run and deleted after it, and everything the test then does,
   it does as an anonymous visitor with a browser.

   The authenticated mile is a second config — `playwright.auth.config.ts`,
   `npm run e2e:auth` — because it needs the Clerk development instance and a
   test account, and this suite must stay runnable without either. */

export default defineConfig({
  testDir: "./tests/e2e",
  outputDir: "./test-results/public",
  testIgnore: "**/*.auth.spec.ts",
  globalSetup: "./tests/e2e/seed.ts",
  globalTeardown: "./tests/e2e/unseed.ts",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: process.env.CI ? "github" : "list",
  timeout: 60_000,
  expect: { timeout: 10_000 },
  use: {
    baseURL: BASE_URL,
    // A phone, as a viewport rather than a window: a phone-sized screenshot is
    // not a phone-sized viewport.
    ...devices["Pixel 7"],
    // Behaviour and dark-palette assertions must not change meaning when
    // the harness default changes. Theme tests opt into light explicitly.
    colorScheme: "dark",
    trace: "retain-on-failure",
  },
  projects: [{ name: "phone" }],
  webServer,
});
