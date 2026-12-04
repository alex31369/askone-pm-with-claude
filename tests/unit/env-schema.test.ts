import { describe, expect, it } from "vitest";
import { EnvError, parseServerEnv, serverEnvSchema } from "@/lib/env-schema";

/* The app refuses to boot on a partial configuration.
   What this pins: the refusal, that it names what is missing, and the line
   between the variables without which there is no product and the ones whose
   absence only turns a feature off. */

const required = {
  APP_URL: "http://localhost:3000",
  INVOICE_SERVICE_URL: "mock",
  SUPABASE_URL: "https://project.supabase.co",
  SUPABASE_SECRET_KEY: "sb_secret_placeholder_for_unit_tests",
  NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY: "pk_test_0123456789",
  CLERK_SECRET_KEY: "sk_test_0123456789",
  PARTICIPANT_COOKIE_SECRET: "x".repeat(48),
  API_TOKEN_PEPPER: "unit-test-pepper-".repeat(3),
  // Required in every environment since 2026-09-21, not only production:
  // the screens no longer carry an "AI is unavailable" state, so the app
  // must refuse to boot rather than render a promise it cannot keep.
  OPENROUTER_API_KEY: "openrouter-placeholder-for-unit-tests",
};

/** Absent means "that feature is off", never "the app is broken": no Clarity
 *  id means no analytics script at all, and no contact address means the
 *  privacy page shows the registered postal one instead of inventing a
 *  mailbox. */
const optional = {
  INVOICE_SERVICE_KEY: "",
  DEMO_ROOM_CODE: "DEMO23",
  RESEND_API_KEY: "",
  EMAIL_FROM: "",
  NEXT_PUBLIC_CLARITY_PROJECT_ID: "abcd1234",
  NEXT_PUBLIC_MEET_PROJECT_NUMBER: "123456789",
  ZOOM_CLIENT_SECRET: "zoom-test-dashboard-secret",
  ZOOM_TEST_HOST_ENABLED: "1",
  TRUSTED_CLIENT_IP_HEADER: "",
  CHATGPT_PLUGIN_ENABLED: "0",
  CHATGPT_PLUGIN_ANY_CALLER: "0",
  OPENAI_APPS_CHALLENGE: "abc123_DEF-456.xyz",
  GOOGLE_OAUTH_CLIENT_ID: "123-abc.apps.googleusercontent.com",
  GOOGLE_SLIDES_OAUTH_CLIENT_ID: "",
  GOOGLE_SLIDES_SERVICE_ACCOUNT_EMAIL: "",
  NEXT_PUBLIC_LEGAL_CONTACT_EMAIL: "privacy@example.com",
};

describe("the environment schema", () => {
  it("requires explicit invoice selection, HTTPS/key for HTTP and refuses a deployed mock", () => {
    expect(() => parseServerEnv({ ...required, INVOICE_SERVICE_URL: undefined })).toThrow(/INVOICE_SERVICE_URL/);
    expect(() => parseServerEnv({ ...required, INVOICE_SERVICE_URL: "typo" })).toThrow(EnvError);
    expect(parseServerEnv(required).INVOICE_SERVICE_URL).toBe("mock");
    expect(() => parseServerEnv({ ...required, APP_URL: "https://askone.org" })).toThrow(/INVOICE_SERVICE_URL/);
    expect(() => parseServerEnv({ ...required, INVOICE_SERVICE_URL: "http://invoices.example.test" })).toThrow(/INVOICE_SERVICE_URL/);
    expect(() => parseServerEnv({ ...required, INVOICE_SERVICE_URL: "https://invoices.example.test" })).toThrow(/INVOICE_SERVICE_KEY/);
    expect(parseServerEnv({ ...required, APP_URL: "https://askone.org", INVOICE_SERVICE_URL: "https://invoices.example.test", INVOICE_SERVICE_KEY: "unit-app-key" }).INVOICE_SERVICE_URL).toBe("https://invoices.example.test");
  });
  it("leaves the real Zoom context secret optional", () => {
    expect(parseServerEnv(required).ZOOM_CLIENT_SECRET).toBeUndefined();
    expect(parseServerEnv({ ...required, ZOOM_CLIENT_SECRET: "" }).ZOOM_CLIENT_SECRET).toBe("");
    expect(parseServerEnv({ ...required, ZOOM_CLIENT_SECRET: "zoom-test-dashboard-secret" }).ZOOM_CLIENT_SECRET).toBe("zoom-test-dashboard-secret");
  });
  it("defaults the shared test host off and requires an explicit 1 to enable it", () => {
    expect(parseServerEnv(required).ZOOM_TEST_HOST_ENABLED).toBe("0");
    for (const value of ["", "0", "1"]) {
      expect(parseServerEnv({ ...required, ZOOM_TEST_HOST_ENABLED: value }).ZOOM_TEST_HOST_ENABLED).toBe(value);
    }
    expect(parseServerEnv({ ...required, ZOOM_CLIENT_SECRET: "", ZOOM_TEST_HOST_ENABLED: "1" }).ZOOM_TEST_HOST_ENABLED).toBe("1");
    for (const value of ["true", "false", "2", "test-host"]) {
      expect(() => parseServerEnv({ ...required, ZOOM_TEST_HOST_ENABLED: value })).toThrow(/ZOOM_TEST_HOST_ENABLED/);
    }
  });
  it("trusts only Netlify's or Cloudflare's client-IP header, never a forwarded one", () => {
    expect(parseServerEnv(required).TRUSTED_CLIENT_IP_HEADER).toBe("");
    expect(parseServerEnv({ ...required, TRUSTED_CLIENT_IP_HEADER: "cf-connecting-ip" }).TRUSTED_CLIENT_IP_HEADER).toBe("cf-connecting-ip");
    for (const value of ["x-forwarded-for", "x-real-ip", "true-client-ip"]) {
      expect(() => parseServerEnv({ ...required, TRUSTED_CLIENT_IP_HEADER: value })).toThrow(/TRUSTED_CLIENT_IP_HEADER/);
    }
  });
  it("requires a numeric Meet project number when configured", () => {
    expect(parseServerEnv({ ...required, NEXT_PUBLIC_MEET_PROJECT_NUMBER: "123456789" }).NEXT_PUBLIC_MEET_PROJECT_NUMBER).toBe("123456789");
    expect(() => parseServerEnv({ ...required, NEXT_PUBLIC_MEET_PROJECT_NUMBER: "askone-project" })).toThrow(EnvError);
  });
  it("accepts a complete configuration", () => {
    expect(parseServerEnv(required).APP_URL).toBe("http://localhost:3000");
  });

  it("accepts the optional variables when they are there", () => {
    const parsed = parseServerEnv({ ...required, ...optional });
    expect(parsed.NEXT_PUBLIC_CLARITY_PROJECT_ID).toBe("abcd1234");
    expect(parsed.NEXT_PUBLIC_LEGAL_CONTACT_EMAIL).toBe("privacy@example.com");
  });

  it("boots without them, and without the features they carry", () => {
    for (const key of Object.keys(optional)) {
      expect(() => parseServerEnv({ ...required, ...optional, [key]: undefined }), key).not.toThrow();
      // Empty is how a `.env` file spells "not configured yet".
      expect(() => parseServerEnv({ ...required, ...optional, [key]: "" }), key).not.toThrow();
    }
  });

  it("takes the Meet sign-in's public Google client ID alone, and ignores the retired client secret", () => {
    // Google Identity Services needs no secret (2026-10-06). Production still
    // carries the old one until the owner deletes it; it must not stop a boot.
    const parsed = parseServerEnv({ ...required, GOOGLE_OAUTH_CLIENT_ID: "123-abc.apps.googleusercontent.com", GOOGLE_OAUTH_CLIENT_SECRET: "left-over" });
    expect(parsed.GOOGLE_OAUTH_CLIENT_ID).toBe("123-abc.apps.googleusercontent.com");
    expect(parsed).not.toHaveProperty("GOOGLE_OAUTH_CLIENT_SECRET");
    expect(parseServerEnv({ ...required, GOOGLE_OAUTH_CLIENT_ID: "  123-abc.apps.googleusercontent.com " }).GOOGLE_OAUTH_CLIENT_ID).toBe("123-abc.apps.googleusercontent.com");
    // It reaches the page, so nothing but a client ID's characters.
    for (const value of ["123 abc", "x\"><script>", "id;evil"]) {
      expect(() => parseServerEnv({ ...required, GOOGLE_OAUTH_CLIENT_ID: value }), value).toThrow(/GOOGLE_OAUTH_CLIENT_ID/);
    }
  });

  it("requires OpenRouter in every environment, not only production", () => {
    // The owner's decision on 2026-09-21. The receipt for pinning it in both
    // directions: while the key was production-only, a development boot fell
    // through to the deterministic classifier behind a UI that offered AI
    // moderation, and nothing said so.
    for (const mode of ["development", "test", "production"]) {
      expect(() => parseServerEnv({ ...required, NODE_ENV: mode, OPENROUTER_API_KEY: undefined }), mode)
        .toThrow(/OPENROUTER_API_KEY/);
      expect(() => parseServerEnv({ ...required, NODE_ENV: mode, OPENROUTER_API_KEY: "" }), mode)
        .toThrow(/OPENROUTER_API_KEY/);
      expect(() => parseServerEnv({ ...required, NODE_ENV: mode }), mode).not.toThrow();
    }
  });

  it("enables Slides only with its add-on OAuth client and deployment service account together", () => {
    const slides = { GOOGLE_SLIDES_OAUTH_CLIENT_ID: "123-slides.apps.googleusercontent.com",
      GOOGLE_SLIDES_SERVICE_ACCOUNT_EMAIL: "slides-deployment@example.iam.gserviceaccount.com" };
    const off = parseServerEnv(required);
    expect(off.GOOGLE_SLIDES_OAUTH_CLIENT_ID).toBe("");
    expect(off.GOOGLE_SLIDES_SERVICE_ACCOUNT_EMAIL).toBe("");
    expect(parseServerEnv({ ...required, ...slides })).toMatchObject(slides);
    expect(parseServerEnv({ ...required, GOOGLE_SLIDES_OAUTH_CLIENT_ID: "", GOOGLE_SLIDES_SERVICE_ACCOUNT_EMAIL: "" }))
      .toMatchObject({ GOOGLE_SLIDES_OAUTH_CLIENT_ID: "", GOOGLE_SLIDES_SERVICE_ACCOUNT_EMAIL: "" });
    for (const key of Object.keys(slides)) {
      for (const value of [undefined, ""]) {
        expect(() => parseServerEnv({ ...required, ...slides, [key]: value }), key).toThrow(/Configure GOOGLE_SLIDES_OAUTH_CLIENT_ID and GOOGLE_SLIDES_SERVICE_ACCOUNT_EMAIL together/);
      }
    }
    for (const value of ["client with spaces", "x\"><script>"]) {
      expect(() => parseServerEnv({ ...required, ...slides, GOOGLE_SLIDES_OAUTH_CLIENT_ID: value })).toThrow(/GOOGLE_SLIDES_OAUTH_CLIENT_ID/);
    }
    expect(() => parseServerEnv({ ...required, ...slides, GOOGLE_SLIDES_SERVICE_ACCOUNT_EMAIL: "not an email" }))
      .toThrow(/GOOGLE_SLIDES_SERVICE_ACCOUNT_EMAIL/);
  });

  it("refuses to boot when a required variable is missing, and names it", () => {
    for (const key of Object.keys(required)) {
      const partial = { ...required, [key]: undefined };
      expect(() => parseServerEnv(partial), key).toThrow(EnvError);
      try {
        parseServerEnv(partial);
      } catch (error) {
        expect((error as Error).message).toContain(key);
      }
    }
  });

  it("refuses a variable that is present but empty", () => {
    expect(() => parseServerEnv({ ...required, PARTICIPANT_COOKIE_SECRET: "" })).toThrow(EnvError);
  });

  it("requires at least 32 characters for the API token pepper", () => {
    expect(() => parseServerEnv({ ...required, API_TOKEN_PEPPER: "x".repeat(31) })).toThrow(EnvError);
    expect(() => parseServerEnv({ ...required, API_TOKEN_PEPPER: "x".repeat(32) })).not.toThrow();
  });

  it("refuses keys from the wrong provider", () => {
    expect(() => parseServerEnv({ ...required, CLERK_SECRET_KEY: "pk_test_0123456789" })).toThrow(
      EnvError,
    );
  });

  it("refuses a contact address that is not an address", () => {
    expect(() =>
      parseServerEnv({ ...required, NEXT_PUBLIC_LEGAL_CONTACT_EMAIL: "write to us" }),
    ).toThrow(EnvError);
  });

  it("requires the email key and verified sender together", () => {
    expect(() => parseServerEnv({ ...required, RESEND_API_KEY: "re_test_12345" })).toThrow(EnvError);
    expect(() => parseServerEnv({ ...required, EMAIL_FROM: "qa@example.com" })).toThrow(EnvError);
    expect(() => parseServerEnv({ ...required, RESEND_API_KEY: "re_test_12345", EMAIL_FROM: "qa@example.com" })).not.toThrow();
  });

  it("covers every variable the app reads, and no others", () => {
    expect(Object.keys(serverEnvSchema.shape).sort()).toEqual(
      [...Object.keys(required), ...Object.keys(optional)].sort(),
    );
  });

  // 2026-11-07, the adoption pass of the saas-authorization and environments skills.
  it("admits the ChatGPT any-caller test mode only on a loopback APP_URL", () => {
    expect(parseServerEnv({ ...required, CHATGPT_PLUGIN_ANY_CALLER: "1" }).CHATGPT_PLUGIN_ANY_CALLER).toBe("1");
    expect(parseServerEnv({ ...required, APP_URL: "http://127.0.0.1:3101", CHATGPT_PLUGIN_ANY_CALLER: "1" }).CHATGPT_PLUGIN_ANY_CALLER).toBe("1");
    for (const APP_URL of ["https://askone.org", "https://askone-dev.netlify.app", "https://localhost.example.com"]) {
      expect(() => parseServerEnv({ ...required, APP_URL, CHATGPT_PLUGIN_ANY_CALLER: "1" })).toThrow(/CHATGPT_PLUGIN_ANY_CALLER/);
      expect(parseServerEnv({ ...required, APP_URL, INVOICE_SERVICE_URL: "https://invoices.example.test", INVOICE_SERVICE_KEY: "unit-key", CHATGPT_PLUGIN_ANY_CALLER: "0" }).CHATGPT_PLUGIN_ANY_CALLER).toBe("0");
    }
  });

  it("refuses the publishable Supabase key where the secret key belongs", () => {
    expect(() => parseServerEnv({ ...required, SUPABASE_SECRET_KEY: "sb_publishable_0123456789abcdef" })).toThrow(/SUPABASE_SECRET_KEY/);
  });

  it("refuses a secret-shaped value in a public variable without echoing it", () => {
    for (const secret of ["sk_live_0123456789abcdef", "sb_secret_0123456789abcdef", "sk-or-v1-0123456789", "re_0123456789", "-----BEGIN PRIVATE KEY-----"]) {
      let message = "";
      try { parseServerEnv({ ...required, NEXT_PUBLIC_CLARITY_PROJECT_ID: secret }); } catch (error) { message = String(error); }
      expect(message).toMatch(/NEXT_PUBLIC_CLARITY_PROJECT_ID/);
      expect(message).not.toContain(secret);
    }
    expect(parseServerEnv({ ...required, NEXT_PUBLIC_CLARITY_PROJECT_ID: "abcd1234ef" }).NEXT_PUBLIC_CLARITY_PROJECT_ID).toBe("abcd1234ef");
  });
});
