import "dotenv/config";
import "./scripts/check-test-env.mjs";
import { defineConfig, devices } from "@playwright/test";
import { BASE_URL } from "./tests/e2e/support/server";

// A real grant carries credentials in requests and callback URLs. Never record
// Playwright traces, video, screenshots, storage state or raw network traffic.
export default defineConfig({
  testDir: "./tests/oauth", testMatch: "acceptance.spec.ts",
  globalSetup: "./tests/oauth/setup.ts", outputDir: "./test-results/oauth-runner",
  workers: 1, retries: 0, timeout: 180_000, reporter: "list",
  use: { ...devices["Desktop Chrome"], baseURL: BASE_URL,
    trace: "off", screenshot: "off", video: "off" },
});
