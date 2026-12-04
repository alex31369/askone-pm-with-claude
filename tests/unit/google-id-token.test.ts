import { describe, expect, it, vi } from "vitest";
import { generateKeyPairSync, sign, type KeyObject } from "node:crypto";
vi.mock("server-only", () => ({}));
import { createGoogleIdTokenVerifier, fetchGoogleKeys, googleKeysFromJwks, keySetAge, GOOGLE_CERTS_URL,
  GOOGLE_KEY_REFRESH_MS, GOOGLE_KEY_RETRY_MS, GoogleKeysUnavailable, MAX_ID_TOKEN_LENGTH } from "@/lib/google-id-token";

/* Real RS256 signatures and the real verifier, against keys made here: a local
   JWKS stands in for https://www.googleapis.com/oauth2/v3/certs, and nothing
   leaves the machine. Google's real keys are never needed to prove the checks. */

const google = generateKeyPairSync("rsa", { modulusLength: 2048 });
const stranger = generateKeyPairSync("rsa", { modulusLength: 2048 });
const KID = "google-key-1";
const jwk = (key: KeyObject, kid = KID) => ({ ...key.export({ format: "jwk" }), kid, alg: "RS256", use: "sig" });
const JWKS = { keys: [jwk(google.publicKey)] };

const CLIENT = "1234-askone.apps.googleusercontent.com";
const NONCE = "n".repeat(43);
const NOW = Date.parse("2026-10-06T12:00:00Z");
const seconds = Math.floor(NOW / 1000);
const b64 = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
const claims = (change: Record<string, unknown> = {}) => ({ iss: "https://accounts.google.com", azp: CLIENT, aud: CLIENT,
  sub: "110169484474386276334", email: "person@example.com", email_verified: true, name: "A Person",
  picture: "https://lh3.googleusercontent.com/a/x", iat: seconds - 10, exp: seconds + 3590, nonce: NONCE, ...change });
function token(payload: Record<string, unknown> = claims(), { key = google.privateKey, header = { alg: "RS256", kid: KID, typ: "JWT" } as Record<string, unknown> } = {}) {
  const head = `${b64(header)}.${b64(payload)}`;
  return `${head}.${sign("sha256", Buffer.from(head), key).toString("base64url")}`;
}
function verifier(jwks: unknown = JWKS, now = () => NOW) {
  const load = vi.fn(async () => ({ keys: googleKeysFromJwks(jwks), maxAgeMs: 6 * 3600_000 }));
  return { load, ...createGoogleIdTokenVerifier(load, now) };
}
const expected = { clientId: CLIENT, nonce: NONCE };

describe("Google ID token verification", () => {
  it("returns only the subject and expiry of a token Google signed for us and this browser's nonce", async () => {
    const result = await verifier().verify(token(), expected);
    expect(result).toEqual({ subject: "110169484474386276334", expiresAt: (seconds + 3590) * 1000 });
    // The email, name and picture inside the token never leave the verifier.
    expect(JSON.stringify(result)).not.toMatch(/example\.com|Person|googleusercontent/);
    // Google documents both issuer spellings.
    expect(await verifier().verify(token(claims({ iss: "accounts.google.com" })), expected)).not.toBeNull();
  });

  it.each([
    ["another client's audience", { aud: "9999-other.apps.googleusercontent.com", azp: "9999-other.apps.googleusercontent.com" }],
    ["an audience list naming us when another party is the authorized one", { aud: [CLIENT, "9999-other"], azp: "9999-other" }],
    ["another issuer", { iss: "https://evil.example" }],
    ["an issuer that only looks like Google's", { iss: "https://accounts.google.com.evil.example" }],
    ["an expired token", { exp: seconds - 1 }],
    ["a token expiring this very second", { exp: seconds }],
    ["a token issued in the future", { iat: seconds + 3600 }],
    ["a token not valid yet", { nbf: seconds + 3600 }],
    ["no nonce", { nonce: undefined }],
    ["another browser's nonce", { nonce: "x".repeat(43) }],
    ["a nonce that only starts like ours", { nonce: NONCE.slice(0, 42) }],
    ["no subject", { sub: "" }],
  ])("refuses %s", async (_label, change) => {
    expect(await verifier().verify(token(claims(change)), expected)).toBeNull();
  });

  it("refuses a bad signature: another key under Google's kid, a flipped byte, and a moved payload", async () => {
    const { verify } = verifier();
    expect(await verify(token(claims(), { key: stranger.privateKey }), expected)).toBeNull();
    const good = token();
    const [head, payload, signature] = good.split(".");
    const flipped = Buffer.from(signature, "base64url"); flipped[10] ^= 1;
    expect(await verify(`${head}.${payload}.${flipped.toString("base64url")}`, expected)).toBeNull();
    // A valid signature over one payload does not cover another.
    expect(await verify(`${head}.${b64(claims({ sub: "attacker" }))}.${signature}`, expected)).toBeNull();
    expect(await verify(good, expected)).not.toBeNull();
  });

  it("pins RS256 before choosing a key: none, HS256 with the public key, and missing kids end there", async () => {
    const { verify, load } = verifier();
    const unsigned = `${b64({ alg: "none", kid: KID })}.${b64(claims())}.`;
    expect(await verify(unsigned, expected)).toBeNull();
    const hs = `${b64({ alg: "HS256", kid: KID })}.${b64(claims())}.c2lnbmF0dXJl`;
    expect(await verify(hs, expected)).toBeNull();
    expect(await verify(token(claims(), { header: { alg: "RS256" } }), expected)).toBeNull();
    // None of them was worth asking Google for its keys.
    expect(load).not.toHaveBeenCalled();
  });

  it("refuses shapes that are not a compact JWT, oversized input and a missing expectation", async () => {
    const { verify, load } = verifier();
    for (const value of ["", "a.b", "a.b.c.d", "a.!!!.c", `${token()} `, "x".repeat(MAX_ID_TOKEN_LENGTH + 1)]) {
      expect(await verify(value, expected), value.slice(0, 20)).toBeNull();
    }
    expect(await verify(token(), { clientId: CLIENT, nonce: "" })).toBeNull();
    expect(await verify(token(), { clientId: "", nonce: NONCE })).toBeNull();
    expect(load).not.toHaveBeenCalled();
  });
});

describe("Workspace HTTP add-on ID token verification", () => {
  const endpoint = "https://askone.test/api/slides/events";
  const serviceAccountEmail = "slides-deployment@example.iam.gserviceaccount.com";
  const system = (change: Record<string, unknown> = {}) => claims({ aud: endpoint, azp: undefined, nonce: undefined,
    email: serviceAccountEmail, email_verified: true, ...change });
  const systemExpected = { audience: endpoint, serviceAccountEmail };

  it("verifies the system deployment and user independently, retaining only subject and expiry", async () => {
    const { verifyAddOn, verify, load } = verifier();
    expect(await verifyAddOn(token(system()), systemExpected)).toEqual({ subject: "110169484474386276334", expiresAt: (seconds + 3590) * 1000 });
    const result = await verifyAddOn(token(claims({ nonce: undefined })), { audience: CLIENT });
    expect(result).toEqual({ subject: "110169484474386276334", expiresAt: (seconds + 3590) * 1000 });
    expect(JSON.stringify(result)).not.toMatch(/email|Person|picture|googleusercontent/);
    expect(await verifyAddOn(token(system({ iss: "accounts.google.com" })), systemExpected)).not.toBeNull();
    // Add-on verification cannot loosen the browser sign-in's nonce check.
    expect(await verify(token(claims({ nonce: undefined })), expected)).toBeNull();
    expect(await verify(token(), expected)).not.toBeNull();
    expect(load).toHaveBeenCalledOnce();
  });

  it.each([
    ["another endpoint", { aud: "https://askone.test/api/slides/other" }],
    ["a URL with an extra query", { aud: `${endpoint}?action=home` }],
    ["an audience list", { aud: [endpoint], azp: endpoint }],
    ["another issuer", { iss: "https://evil.example" }],
    ["a misleading issuer", { iss: "https://accounts.google.com.evil.example" }],
    ["another service account", { email: "other@example.iam.gserviceaccount.com" }],
    ["a missing email", { email: undefined }],
    ["an unverified email", { email_verified: false }],
    ["a string pretending to be verified", { email_verified: "true" }],
    ["a missing verification", { email_verified: undefined }],
    ["an expired token", { exp: seconds - 1 }],
    ["expiry at this second", { exp: seconds }],
    ["a future-issued token", { iat: seconds + 301 }],
    ["a future-valid token", { nbf: seconds + 301 }],
    ["an empty subject", { sub: "" }],
    ["an oversized subject", { sub: "s".repeat(201) }],
  ])("refuses %s", async (_label, change) => {
    expect(await verifier().verifyAddOn(token(system(change)), systemExpected)).toBeNull();
  });

  it("refuses signature substitution, unsigned/HS256 tokens and missing expectations before loading keys", async () => {
    const { verifyAddOn, load } = verifier();
    const unsigned = `${b64({ alg: "none", kid: KID })}.${b64(system())}.`;
    const hs = `${b64({ alg: "HS256", kid: KID })}.${b64(system())}.c2lnbmF0dXJl`;
    expect(await verifyAddOn(unsigned, systemExpected)).toBeNull();
    expect(await verifyAddOn(hs, systemExpected)).toBeNull();
    expect(await verifyAddOn(token(system()), { audience: "", serviceAccountEmail })).toBeNull();
    expect(await verifyAddOn(token(system()), { audience: endpoint, serviceAccountEmail: "" })).toBeNull();
    expect(load).not.toHaveBeenCalled();
    expect(await verifyAddOn(token(system(), { key: stranger.privateKey }), systemExpected)).toBeNull();
    expect(await verifyAddOn(token(claims({ sub: "s".repeat(200), nonce: undefined })), { audience: CLIENT })).not.toBeNull();
  });

  it("shares retryable key failure and refresh throttling with Meet verification", async () => {
    const load = vi.fn(async () => { throw new TypeError("offline"); });
    const { verifyAddOn, verify } = createGoogleIdTokenVerifier(load, () => NOW);
    await expect(verifyAddOn(token(system()), systemExpected)).rejects.toBeInstanceOf(GoogleKeysUnavailable);
    await expect(verify(token(), expected)).rejects.toBeInstanceOf(GoogleKeysUnavailable);
    expect(load).toHaveBeenCalledOnce();
  });
});

describe("Google's signing keys", () => {
  it("fetches once and reuses the set while it is fresh", async () => {
    const { verify, load } = verifier();
    await verify(token(), expected); await verify(token(), expected);
    expect(load).toHaveBeenCalledOnce();
  });

  it("refreshes an unknown kid at most once a minute, so random kids cannot make every request a fetch", async () => {
    let time = NOW;
    const { verify, load } = verifier(JWKS, () => time);
    const unknown = token(claims(), { header: { alg: "RS256", kid: "random-kid" } });
    expect(await verify(token(), expected)).not.toBeNull();
    expect(await verify(unknown, expected)).toBeNull();
    expect(await verify(unknown, expected)).toBeNull();
    expect(load).toHaveBeenCalledOnce();
    time += GOOGLE_KEY_REFRESH_MS;
    expect(await verify(unknown, expected)).toBeNull();
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("picks up a rotated key on the next allowed refresh", async () => {
    let time = NOW;
    const rotated = generateKeyPairSync("rsa", { modulusLength: 2048 });
    let jwks: unknown = JWKS;
    const load = vi.fn(async () => ({ keys: googleKeysFromJwks(jwks), maxAgeMs: 6 * 3600_000 }));
    const { verify } = createGoogleIdTokenVerifier(load, () => time);
    expect(await verify(token(), expected)).not.toBeNull();
    jwks = { keys: [jwk(google.publicKey), jwk(rotated.publicKey, "google-key-2")] };
    time += GOOGLE_KEY_REFRESH_MS;
    const next = token(claims({ iat: Math.floor(time / 1000), exp: Math.floor(time / 1000) + 3600 }),
      { key: rotated.privateKey, header: { alg: "RS256", kid: "google-key-2" } });
    expect(await verify(next, expected)).not.toBeNull();
  });

  it("reports an unreachable Google as retryable, never as an invalid token, and retries a missing key set within seconds", async () => {
    let time = NOW;
    let reachable = false;
    const load = vi.fn(async () => {
      if (!reachable) throw new TypeError("fetch failed");
      return { keys: googleKeysFromJwks(JWKS), maxAgeMs: 6 * 3600_000 };
    });
    const { verify } = createGoogleIdTokenVerifier(load, () => time);
    await expect(verify(token(), expected)).rejects.toBeInstanceOf(GoogleKeysUnavailable);
    await expect(verify(token(), expected)).rejects.toBeInstanceOf(GoogleKeysUnavailable);
    expect(load).toHaveBeenCalledOnce();
    time += GOOGLE_KEY_RETRY_MS - 1;
    await expect(verify(token(), expected)).rejects.toBeInstanceOf(GoogleKeysUnavailable);
    expect(load).toHaveBeenCalledOnce();
    // The blip is over: the next call after the short wait fetches and succeeds.
    reachable = true;
    time += 1;
    expect(await verify(token(claims({ iat: Math.floor(time / 1000), exp: Math.floor(time / 1000) + 3600 })), expected)).not.toBeNull();
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("keeps the minute-long wait for an unknown kid while a fresh key set is held, even after a failed refresh", async () => {
    let time = NOW;
    let reachable = true;
    const load = vi.fn(async () => {
      if (!reachable) throw new TypeError("fetch failed");
      return { keys: googleKeysFromJwks(JWKS), maxAgeMs: 6 * 3600_000 };
    });
    const { verify } = createGoogleIdTokenVerifier(load, () => time);
    const unknown = token(claims(), { header: { alg: "RS256", kid: "random-kid" } });
    expect(await verify(token(), expected)).not.toBeNull();
    reachable = false;
    time += GOOGLE_KEY_REFRESH_MS;
    await expect(verify(unknown, expected)).rejects.toBeInstanceOf(GoogleKeysUnavailable);
    expect(load).toHaveBeenCalledTimes(2);
    time += GOOGLE_KEY_RETRY_MS;
    await expect(verify(unknown, expected)).rejects.toBeInstanceOf(GoogleKeysUnavailable);
    expect(load).toHaveBeenCalledTimes(2);
    // A known kid is still verified from the fresh set meanwhile.
    expect(await verify(token(), expected)).not.toBeNull();
  });

  it("stops using a key set once Google's max-age has passed", async () => {
    let time = NOW;
    const load = vi.fn(async () => ({ keys: googleKeysFromJwks(JWKS), maxAgeMs: 120_000 }));
    const { verify } = createGoogleIdTokenVerifier(load, () => time);
    await verify(token(), expected);
    time += 121_000;
    await verify(token(claims({ iat: Math.floor(time / 1000), exp: Math.floor(time / 1000) + 60 })), expected);
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("reads the JWKS document Google serves and its cache lifetime", async () => {
    const fetcher = vi.fn(async () => new Response(JSON.stringify({ keys: [jwk(google.publicKey), { kty: "EC", kid: "ec" }, { kty: "RSA", kid: "enc", n: "AQAB", e: "AQAB", use: "enc" }] }),
      { headers: { "cache-control": "public, max-age=21417, must-revalidate, no-transform" } }));
    const set = await fetchGoogleKeys(fetcher as never);
    expect(fetcher).toHaveBeenCalledWith(GOOGLE_CERTS_URL, expect.objectContaining({ cache: "no-store" }));
    expect([...set.keys.keys()]).toEqual([KID]);
    expect(set.maxAgeMs).toBe(21_417_000);
    await expect(fetchGoogleKeys(vi.fn(async () => new Response("", { status: 500 })) as never)).rejects.toBeInstanceOf(GoogleKeysUnavailable);
    await expect(fetchGoogleKeys(vi.fn(async () => new Response(JSON.stringify({ keys: [] }))) as never)).rejects.toBeInstanceOf(GoogleKeysUnavailable);
    await expect(fetchGoogleKeys(vi.fn(async () => { throw new TypeError("offline"); }) as never)).rejects.toBeInstanceOf(GoogleKeysUnavailable);
  });

  it("clamps the cache lifetime between a minute and a day", () => {
    expect(keySetAge(null)).toBe(60_000);
    expect(keySetAge("max-age=5")).toBe(60_000);
    expect(keySetAge("public, max-age=999999999")).toBe(86_400_000);
    expect(keySetAge("s-maxage=100")).toBe(60_000);
  });
});
