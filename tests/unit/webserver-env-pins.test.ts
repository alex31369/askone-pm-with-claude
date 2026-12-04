import { describe, expect, it } from "vitest";
import { serverEnvSchema } from "@/lib/env-schema";
import { webServer } from "../e2e/support/server";

/* `next start` loads `.env` itself and never overwrites a key already in the
   environment, so an optional key the browser server does not pin is decided
   by whatever the developer's own `.env` holds. On `2026-11-07` that was the
   Resend pair: a developer who set it for an inbox check would have sent real
   mail from every gate run. The rule ("pin every optional configuration in the
   shared webServer.env") held by memory until then; this test holds it
   (`test-harness`, `rules-from-bugs.md`, v1.6.0).

   An optional key is one the schema accepts when absent. A key that must stay
   unpinned is named here with its reason, so a new one fails until someone
   decides. */
const EXEMPT: Record<string, string> = {};

const optionalKeys = Object.entries(serverEnvSchema.shape)
  .filter(([, schema]) => schema.safeParse(undefined).success)
  .map(([key]) => key)
  .sort();

describe("the browser server pins every optional setting", () => {
  it("finds the optional keys it is checking", () => {
    // A guard against the introspection silently finding nothing.
    expect(optionalKeys).toEqual(expect.arrayContaining(["RESEND_API_KEY", "EMAIL_FROM", "ZOOM_TEST_HOST_ENABLED"]));
    expect(optionalKeys).not.toContain("APP_URL");
    expect(optionalKeys).not.toContain("CLERK_SECRET_KEY");
  });

  it.each(optionalKeys)("%s is pinned in webServer.env or exempted with a reason", (key) => {
    const pinned = Object.prototype.hasOwnProperty.call(webServer.env, key);
    expect(pinned || Boolean(EXEMPT[key]), `${key}: pin it in tests/e2e/support/server.ts, or add it to EXEMPT with the reason`).toBe(true);
    expect(pinned && Boolean(EXEMPT[key]), `${key} is both pinned and exempted`).toBe(false);
  });

  it("exempts only keys the schema still has", () => {
    for (const key of Object.keys(EXEMPT)) expect(optionalKeys, `${key} is exempted but no longer optional in the schema`).toContain(key);
  });
});
