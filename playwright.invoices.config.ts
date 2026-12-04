import { defineConfig } from "@playwright/test";
import auth from "./playwright.invoices-auth.config";

/** Bounded mock screen/state crawl, separate from visual:release and the gate.
 * Real development sessions, a read-only local workspace stand-in and both palettes. */
export default defineConfig({ ...auth, testDir: "./tests/visual", testMatch: "invoices.spec.ts",
  outputDir: "./test-results/invoices-camera", timeout: 300_000 });
