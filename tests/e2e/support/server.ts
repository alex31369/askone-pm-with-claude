import type { PlaywrightTestConfig } from "@playwright/test";
import { TEST_ZOOM_CLIENT_SECRET } from "../../support/zoom-context";

/* The one built app both e2e suites talk to, in one place so the public config
   and the authenticated one cannot drift apart.

   The port is not 3000, so a `next dev` you already have open is not what the
   suite is testing. The build goes to its own dist dir for the same reason:
   `next dev` refuses to run twice in one repository. */

export const PORT = Number(process.env.E2E_PORT ?? 3101);
/** A client ID Google has never issued. Meet sign-in is configured in the
 *  harness, as it is in production, so `/embed/meet` is the signed-out panel;
 *  every spec that renders it serves Google's script from a local stand-in
 *  (`tests/e2e/meet-sign-in.spec.ts`), never Google. */
export const MEET_TEST_CLIENT_ID = "000000000000-askonetest.apps.googleusercontent.com";
export const BASE_URL = `http://localhost:${PORT}`;

export const webServer = {
  // This is also the build CI would ship.
  command: `npx next build && npx next start --port ${PORT}`,
  // `DEMO_ROOM_CODE` is pinned empty on purpose. `next start` loads `.env`
  // itself and `@next/env` never overwrites a key already in `process.env`, so
  // an explicit empty string here is what makes the landing deterministic: the
  // public suite asserts the *unconfigured* specimen — no QR, no demo link, no
  // "Live demo room" — and without this pin that assertion passes or fails on
  // whatever a developer happens to have in their own `.env`. It failed exactly
  // that way on 2026-09-20, the hour a demo room was configured locally, and
  // the failure named a landing assertion rather than the environment. The
  // release config overrides this to "RELDEM" by spreading after it; the
  // configured landing is deliberately covered there and not here.
  env: {
    NEXT_DIST_DIR: process.env.NEXT_DIST_DIR ?? ".next-e2e",
    APP_URL: BASE_URL,
    // Invoice browser journeys stay offline, regardless of the developer's .env.
    INVOICE_SERVICE_URL: "mock",
    INVOICE_SERVICE_KEY: "",
    DEMO_ROOM_CODE: "",
    // Pinned empty for the same reason, and with a sharper edge. `Clarity.tsx`
    // renders nothing without an id, so a developer whose own `.env` carries
    // one changes what the cookie test below *means* rather than whether it
    // passes: with no id the two Clarity cookie names cannot be written by any
    // script in the build, so the assertion is vacuous; with one it silently
    // becomes a live third-party check. Neither is what its author meant, and
    // nothing announced which one ran. Pinned off, the suite asserts the off
    // state on purpose — see the test for where the other half is verified.
    // (`2026-09-22`, after the owner configured Clarity on production.)
    NEXT_PUBLIC_CLARITY_PROJECT_ID: "",
    // Pinned to a deliberate address rather than left to `.env`, and pinned
    // *present* rather than empty: production has a support mailbox configured,
    // so the configured footer is the one the gate should be asserting. The
    // value is obviously not real because what the assertions pin is the
    // mechanism — the link, its position, its `mailto:` and its subject tag —
    // while the address itself is configuration. The empty branch is covered at
    // the unit layer, where both can be rendered in one run.
    NEXT_PUBLIC_LEGAL_CONTACT_EMAIL: "support@example.test",
    // Browser suites use the deterministic question-and-name classifier and
    // never spend the developer's real OpenRouter key loaded from `.env` by
    // `next start`. Name samples cover accept, uncertain refusal, confident
    // sanction and provider failure through this same injection.
    OPENROUTER_API_KEY: "test_fake_moderation_key",
    // Harness default shared by both public/auth webServer blocks: encrypted
    // Zoom contexts are real, but use this test dashboard secret, never .env.
    ZOOM_CLIENT_SECRET: TEST_ZOOM_CLIENT_SECRET,
    // Ordinary-browser Zoom journey uses one fixed shared host, never another
    // identity per parameter value. Production remains off unless opted in.
    ZOOM_TEST_HOST_ENABLED: "1",
    // Pinned so `.env` cannot decide whether `/embed/meet` is the picker or
    // the sign-in panel; the picker stays reachable with `choose=1`.
    GOOGLE_OAUTH_CLIENT_ID: MEET_TEST_CLIENT_ID,
    // Pinned off: closing a room through the UI reaches `deliverCloseEmail`, so
    // a developer who sets the Resend pair for an inbox check would otherwise
    // send real mail from every gate run and change what the captures show.
    // The Meet project number changes the embed's session path. (`2026-11-07`,
    // the test-harness adoption pass: every optional key in webServer.env.)
    RESEND_API_KEY: "",
    EMAIL_FROM: "",
    NEXT_PUBLIC_MEET_PROJECT_NUMBER: "",
    // At their defaults, so a developer's `.env` cannot turn on the ChatGPT
    // endpoint or its test switch, choose which header names the caller's IP,
    // or configure the Slides add-on under the gate. No spec here reads any of
    // them; `tests/unit/webserver-env-pins.test.ts` refuses a new optional key
    // until it is pinned here or exempted with a reason (`test-harness`,
    // v1.6.0, `2026-11-07`).
    TRUSTED_CLIENT_IP_HEADER: "",
    CHATGPT_PLUGIN_ENABLED: "",
    CHATGPT_PLUGIN_ANY_CALLER: "",
    OPENAI_APPS_CHALLENGE: "",
    GOOGLE_SLIDES_OAUTH_CLIENT_ID: "",
    GOOGLE_SLIDES_SERVICE_ACCOUNT_EMAIL: "",
  },
  url: `${BASE_URL}/health`,
  reuseExistingServer: !process.env.CI,
  timeout: 300_000,
} satisfies PlaywrightTestConfig["webServer"];
