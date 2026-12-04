import { defineConfig } from "@playwright/test";
import auth from "./playwright.auth.config";
const port = Number(process.env.E2E_PORT ?? 3301), baseURL = `http://localhost:${port}`;

/** Local builder-only invoice journey. Real Clerk sessions, no real database,
 * no provider configuration/reset, no Billing and no invoice-service network. */
export default defineConfig({ ...auth, testMatch: "invoices.auth.spec.ts", globalSetup: "./tests/e2e/invoices-setup.ts", globalTeardown: undefined,
  outputDir: "./test-results/invoices-auth", use: { ...auth.use, baseURL },
  webServer: { ...auth.webServer, command: "node tests/e2e/support/invoices-server.mjs", url: `${baseURL}/sign-in`, reuseExistingServer: false,
    env: { ...(auth.webServer as { env: Record<string, string> }).env, E2E_PORT: String(port), APP_URL: baseURL, NEXT_DIST_DIR: ".next-invoices", INVOICE_SERVICE_URL: "mock", INVOICE_SERVICE_KEY: "" } },
});
