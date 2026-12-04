import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

/* The live, opt-in question and display-name evaluations
   (`npm run moderation:live`). Deliberately a
   separate config rather than a tag or a filter inside `vitest.config.mts`:
   this suite spends real money against a real vendor, and the only safe way to
   keep it out of `npm test` and `npm run gate` is for those commands to be
   structurally unable to reach it. `tests/live/**` is outside the include of
   the ordinary config for the same reason.

   Every harness writes down what it fakes. This one fakes
   nothing at all, which is the entire point of it. */

export default defineConfig({
  test: {
    environment: "node",
    include: ["tests/live/**/*.test.ts"],
    setupFiles: ["tests/setup.ts"],
    testTimeout: 600_000,
    hookTimeout: 60_000,
    fileParallelism: false,
  },
  resolve: {
    alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) },
  },
});
