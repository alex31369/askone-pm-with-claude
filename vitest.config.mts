import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

/* `npm test` = unit + integration. Unit needs nothing;
   integration needs `.env` and talks to the development Supabase project — it
   creates its own workspaces and deletes them again, and never touches a row
   it did not create. */

export default defineConfig({
  test: {
    environment: "node",
    include: ["tests/unit/**/*.test.ts", "tests/integration/**/*.test.ts"],
    setupFiles: ["tests/setup.ts"],
    testTimeout: 30_000,
    hookTimeout: 30_000,
    fileParallelism: false,
  },
  resolve: {
    alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) },
  },
});
