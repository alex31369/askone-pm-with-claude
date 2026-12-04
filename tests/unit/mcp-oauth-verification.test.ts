import { generateKeyPairSync, sign } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { clerkOAuthGrant } from "../support/clerk-oauth-grant";
// Real installed Clerk signature/time/header/audience verifier, local RSA key.
// Only JWKS transport is replaced. No Clerk service or live credential used.
const keys = vi.hoisted(() => ({ publicKey: "" }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/env", () => ({ env: () => ({ APP_URL: "https://askone.example",
  NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY: `pk_test_${Buffer.from("clerk.example$").toString("base64")}`, CLERK_SECRET_KEY: "sk_test_fake" }) }));
vi.mock("@clerk/nextjs/server", async () => {
  const { verifyToken } = await import("@clerk/backend");
  return { clerkClient: vi.fn(async () => ({ jwks: { getJwks: async () => ({ keys: [{ kid: "local-test" }] }) } })),
    verifyToken: (token: string, options: Parameters<typeof verifyToken>[1]) => verifyToken(token, { ...options, jwtKey: keys.publicKey }) };
});
import { clerkMcpOAuthVerifier, createClerkMcpOAuthVerifier, SIGNING_KEY_REFRESH_MS } from "@/lib/mcp-auth";

const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
keys.publicKey = publicKey.export({ type: "spki", format: "pem" }).toString();
function token(overrides: Record<string, unknown> = {}, typ = "at+jwt", kid = "local-test") {
  const now = Math.floor(Date.now() / 1000);
  const body = Buffer.from(JSON.stringify({ ...clerkOAuthGrant.payload, iss: "https://clerk.example",
    aud: "https://askone.example/api/mcp", exp: now + 86401, iat: now, nbf: now - 10, ...overrides })).toString("base64url");
  const header = Buffer.from(JSON.stringify({ alg: "RS256", typ, kid })).toString("base64url");
  const message = `${header}.${body}`;
  return `${message}.${sign("RSA-SHA256", Buffer.from(message), privateKey).toString("base64url")}`;
}
describe("Clerk OAuth JWT verification", () => {
  it("reads org_id from a cryptographically verified access token", async () => {
    expect(Object.keys(clerkOAuthGrant.payload).sort()).toEqual(["aud", "client_id", "exp", "iat", "iss", "jti", "nbf", "org_id", "scope", "sub"]);
    expect(clerkOAuthGrant.header).toMatchObject({ alg: "RS256", typ: "at+jwt" });
    expect(await clerkMcpOAuthVerifier.verify(token())).toEqual({ userId: clerkOAuthGrant.payload.sub,
      clientId: clerkOAuthGrant.payload.client_id, orgId: clerkOAuthGrant.payload.org_id,
      scopes: ["openid", "profile", "email", "user:org:read", "offline_access"] });
  });
  it("allows a small issuer clock difference but explicitly refuses expired tokens", async () => {
    const now = Math.floor(Date.now() / 1000);
    expect(await clerkMcpOAuthVerifier.verify(token({ iat: now + 2, nbf: now + 2 }))).not.toBeNull();
    expect(await clerkMcpOAuthVerifier.verify(token({ iat: now + 60 }))).toBeNull();
    expect(await clerkMcpOAuthVerifier.verify(token({ exp: now - 1 }))).toBeNull();
  });
  it.each([
    ["expired", { exp: 1 }, "at+jwt"],
    ["not yet valid", { nbf: Math.floor(Date.now() / 1000) + 3600 }, "at+jwt"],
    ["other resource", { aud: "https://other.example/api/mcp" }, "at+jwt"],
    ["no audience", { aud: undefined }, "at+jwt"],
    ["other issuer", { iss: "https://other.clerk.example" }, "at+jwt"],
    ["session or ID token", {}, "JWT"],
    ["machine subject", { sub: "mch_a" }, "at+jwt"],
  ] as const)("rejects %s", async (_name, claims, typ) => {
    expect(await clerkMcpOAuthVerifier.verify(token(claims, typ))).toBeNull();
  });
  it("rejects tampering, opaque OAuth tokens and Clerk API keys", async () => {
    const signed = token();
    const segments = signed.split(".");
    const altered = `${segments[0]}.${Buffer.from(JSON.stringify({ org_id: "org_b" })).toString("base64url")}.${segments[2]}`;
    for (const raw of [altered, "oat_opaque", "ak_clerk_key", "bad"]) expect(await clerkMcpOAuthVerifier.verify(raw)).toBeNull();
  });
});

describe("an unknown signing key id cannot make every request a Clerk Backend API call", () => {
  // A stranger needs no account to send JWT-shaped strings with random kids;
  // Clerk's verifier would fetch JWKS from the Backend API for each one.
  function gate() {
    const clock = { now: 1_000_000 };
    const load = vi.fn(async () => ["local-test"]);
    return { clock, load, verifier: createClerkMcpOAuthVerifier(load, () => clock.now) };
  }
  it("refreshes the key list at most once a minute for unknown kids, and refuses them as invalid", async () => {
    const { clock, load, verifier } = gate();
    for (let i = 0; i < 50; i++) expect(await verifier.verify(token({}, "at+jwt", `random-${i}`))).toBeNull();
    expect(load).toHaveBeenCalledTimes(1);
    clock.now += SIGNING_KEY_REFRESH_MS;
    expect(await verifier.verify(token({}, "at+jwt", "random-later"))).toBeNull();
    expect(load).toHaveBeenCalledTimes(2);
  });
  it("still verifies a real key without refetching, under a flood of unknown kids", async () => {
    const { load, verifier } = gate();
    expect(await verifier.verify(token({}, "at+jwt", "random-first"))).toBeNull();
    expect(await verifier.verify(token())).not.toBeNull();
    expect(load).toHaveBeenCalledTimes(1);
  });
  it("shares one refresh between concurrent requests", async () => {
    const { load, verifier } = gate();
    await Promise.all(Array.from({ length: 20 }, (_, i) => verifier.verify(token({}, "at+jwt", `burst-${i}`))));
    expect(load).toHaveBeenCalledTimes(1);
  });
  it("needs a JWT header with a kid before looking anything up", async () => {
    const { load, verifier } = gate();
    const noKid = `${Buffer.from(JSON.stringify({ alg: "RS256", typ: "at+jwt" })).toString("base64url")}.e30.sig`;
    for (const raw of ["oat_opaque", "a.b", "!!!.e30.sig", noKid]) expect(await verifier.verify(raw)).toBeNull();
    expect(load).not.toHaveBeenCalled();
  });
  it("answers 503 when the key list cannot be loaded, and does not retry it within the minute", async () => {
    const { clock, load, verifier } = gate();
    load.mockRejectedValue(new Error("clerk down"));
    await expect(verifier.verify(token())).rejects.toMatchObject({ status: 503, code: "authorization_unavailable" });
    await expect(verifier.verify(token({}, "at+jwt", "random"))).rejects.toMatchObject({ status: 503 });
    expect(load).toHaveBeenCalledTimes(1);
    load.mockResolvedValue(["local-test"]);
    clock.now += SIGNING_KEY_REFRESH_MS;
    expect(await verifier.verify(token())).not.toBeNull();
    expect(load).toHaveBeenCalledTimes(2);
  });
});
