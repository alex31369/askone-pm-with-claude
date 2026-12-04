import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { generateKeyPairSync, sign } from "node:crypto";
import type { GoogleIdTokenVerifier } from "@/lib/google-id-token";

const runtime = vi.hoisted(() => ({ verifier: null as GoogleIdTokenVerifier | null }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/env", () => ({ env: () => ({ APP_URL: "https://askone.test/base?not-the-callback=1",
  GOOGLE_OAUTH_CLIENT_ID: "meet-web.apps.googleusercontent.com",
  GOOGLE_SLIDES_OAUTH_CLIENT_ID: "slides-client.apps.googleusercontent.com",
  GOOGLE_SLIDES_SERVICE_ACCOUNT_EMAIL: "deployment@example.iam.gserviceaccount.com",
  API_TOKEN_PEPPER: "slides-unit-pepper-".repeat(3) }) }));
vi.mock("@/lib/google-id-token", async original => {
  const actual = await original<typeof import("@/lib/google-id-token")>();
  return { ...actual, googleIdTokens: {
    verify: (...args: Parameters<GoogleIdTokenVerifier["verify"]>) => runtime.verifier!.verify(...args),
    verifyAddOn: (...args: Parameters<GoogleIdTokenVerifier["verifyAddOn"]>) => runtime.verifier!.verifyAddOn(...args),
  } };
});
import { createGoogleIdTokenVerifier, googleKeysFromJwks, GoogleKeysUnavailable } from "@/lib/google-id-token";
import { googleSlidesEnabled, verifySlidesCaller } from "@/lib/google-slides-auth";
import { hashZoomUser } from "@/lib/zoom-host-crypto";

// Real RSA signatures and verifier; only Google's key endpoint and server
// configuration are local doubles. No Google service or database is contacted.
const google = generateKeyPairSync("rsa", { modulusLength: 2048 });
const now = Date.parse("2026-11-03T12:00:00Z");
const seconds = now / 1000;
const audience = "https://askone.test/api/slides/events";
const client = "slides-client.apps.googleusercontent.com";
const serviceEmail = "deployment@example.iam.gserviceaccount.com";
const userSubject = "same-google-subject";
const jwks = { keys: [{ ...google.publicKey.export({ format: "jwk" }), kid: "local-google", alg: "RS256" }] };
const b64 = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
function token(change: Record<string, unknown> = {}, header: Record<string, unknown> = { alg: "RS256", kid: "local-google" }) {
  const head = `${b64(header)}.${b64({ iss: "https://accounts.google.com", aud: client, sub: userSubject,
    exp: seconds + 60, iat: seconds - 10, email: "host@example.com", email_verified: true, name: "Host Name", ...change })}`;
  return `${head}.${sign("sha256", Buffer.from(head), google.privateKey).toString("base64url")}`;
}
const system = (change: Record<string, unknown> = {}) => token({ aud: audience, sub: "deployment-subject", email: serviceEmail, ...change });

beforeEach(() => {
  vi.stubEnv("GOOGLE_SLIDES_OAUTH_CLIENT_ID", client);
  vi.stubEnv("GOOGLE_SLIDES_SERVICE_ACCOUNT_EMAIL", serviceEmail);
  runtime.verifier = createGoogleIdTokenVerifier(async () => ({ keys: googleKeysFromJwks(jwks), maxAgeMs: 3600_000 }), () => now);
});
afterEach(() => { vi.unstubAllEnvs(); });

describe("Slides caller authentication", () => {
  it("requires both optional deployment values to enable Slides", () => {
    expect(googleSlidesEnabled()).toBe(true);
    for (const name of ["GOOGLE_SLIDES_OAUTH_CLIENT_ID", "GOOGLE_SLIDES_SERVICE_ACCOUNT_EMAIL"]) {
      const value = process.env[name];
      vi.stubEnv(name, ""); expect(googleSlidesEnabled()).toBe(false);
      vi.stubEnv(name, "  "); expect(googleSlidesEnabled()).toBe(false);
      vi.stubEnv(name, value);
    }
  });

  it("requires two valid tokens and derives precisely the existing Meet identity from the user subject", async () => {
    const result = await verifySlidesCaller(`Bearer ${system()}`, token());
    expect(result).toEqual({ uid: `google:${userSubject}`, userHash: hashZoomUser(`google:${userSubject}`, "slides-unit-pepper-".repeat(3)) });
    expect(JSON.stringify(result)).not.toMatch(/host@example|deployment@example|Host Name/);
    expect(await verifySlidesCaller(`bearer ${system()}`, token({ email: "other@example.com", name: "Changed Name" }))).toEqual(result);
    expect(await verifySlidesCaller(`Bearer ${system()}`, token({ sub: "another-google-subject" }))).not.toEqual(result);
  });

  it.each([null, "", "Basic anything", "Bearer", "Bearer wrong", "Bearer a.b.c extra", "Bearer a.b.c\n"])("refuses a malformed Authorization header: %s", async header => {
    expect(await verifySlidesCaller(header, token())).toBeNull();
  });

  it.each([
    ["wrong system issuer", { iss: "https://evil.example" }, {}],
    ["wrong callback audience", { aud: "https://askone.test/api/slides/other" }, {}],
    ["client ID as system audience", { aud: client }, {}],
    ["wrong service account", { email: "someone@example.iam.gserviceaccount.com" }, {}],
    ["unverified service email", { email_verified: false }, {}],
    ["string email verification", { email_verified: "true" }, {}],
    ["expired system token", { exp: seconds }, {}],
    ["wrong user issuer", {}, { iss: "https://evil.example" }],
    ["Meet client audience", {}, { aud: "meet-web.apps.googleusercontent.com" }],
    ["callback as user audience", {}, { aud: audience }],
    ["expired user token", {}, { exp: seconds }],
  ])("refuses %s even when the other token is valid", async (_label, systemChanges, userChanges) => {
    expect(await verifySlidesCaller(`Bearer ${system(systemChanges)}`, token(userChanges))).toBeNull();
  });

  it("rejects an unsigned or incorrectly signed token in either position", async () => {
    const unsigned = (aud: string) => `${b64({ alg: "none" })}.${b64({ sub: userSubject, aud })}.`;
    expect(await verifySlidesCaller(`Bearer ${unsigned(audience)}`, token())).toBeNull();
    expect(await verifySlidesCaller(`Bearer ${system()}`, unsigned(client))).toBeNull();
    const altered = `${token().split(".").slice(0, 2).join(".")}.c2lnbmF0dXJl`;
    expect(await verifySlidesCaller(`Bearer ${system()}`, altered)).toBeNull();
    expect(await verifySlidesCaller(`Bearer ${altered}`, token())).toBeNull();
  });

  it("logs which check refused a token, never its subject or any email it carries", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      // A user's own ID token sent as the system token, and one with the wrong audience.
      expect(await verifySlidesCaller(`Bearer ${token()}`, token())).toBeNull();
      expect(await verifySlidesCaller(`Bearer ${system()}`, token({ aud: "someone-else" }))).toBeNull();
      const logged = warn.mock.calls.map(call => call.join(" "));
      expect(logged).toHaveLength(2);
      expect(logged[0]).toContain('"serviceAccount":false'); expect(logged[1]).toContain('"aud":"someone-else"');
      for (const line of logged) {
        expect(line).not.toContain("host@example.com"); expect(line).not.toContain(serviceEmail);
        expect(line).not.toContain(userSubject); expect(line).not.toContain("Host Name");
      }
    } finally { warn.mockRestore(); }
  });

  it("does not authenticate a caller while disabled", async () => {
    vi.stubEnv("GOOGLE_SLIDES_OAUTH_CLIENT_ID", "");
    expect(await verifySlidesCaller(`Bearer ${system()}`, token())).toBeNull();
  });

  it("propagates a Google signing-key outage as retryable", async () => {
    runtime.verifier = createGoogleIdTokenVerifier(async () => { throw new TypeError("offline"); }, () => now);
    await expect(verifySlidesCaller(`Bearer ${system()}`, token())).rejects.toBeInstanceOf(GoogleKeysUnavailable);
  });
});
