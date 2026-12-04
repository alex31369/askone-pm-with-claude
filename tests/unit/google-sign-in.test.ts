import { beforeEach, describe, expect, it, vi } from "vitest";
import { generateKeyPairSync, sign } from "node:crypto";
import { NextRequest } from "next/server";

/* The Meet panel's Google Identity Services sign-in, at the route boundary:
   the nonce cookie, the nonce route and the credential route, with the real
   ID-token verifier running against a local key set (no Google), and the
   database spend faked (`tests/integration/meet-sign-in.test.ts` runs it for
   real). What a browser sends is set per test: Origin and the cookie jar. */

const google = generateKeyPairSync("rsa", { modulusLength: 2048 });
const KID = "local-google-key";
const CLIENT = "client-1.apps.googleusercontent.com";
const state = vi.hoisted(() => ({
  enabled: true, surface: "meet", origin: "https://askone.test" as string | null,
  set: [] as { name: string; value: string; options: Record<string, unknown> }[],
  complete: vi.fn(), keys: vi.fn(), verifier: null as null | { verify: (...args: never[]) => unknown },
}));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/env", () => ({ env: () => ({ APP_URL: "https://askone.test", PARTICIPANT_COOKIE_SECRET: "unit-cookie-secret-".repeat(4),
  GOOGLE_OAUTH_CLIENT_ID: state.enabled ? "client-1.apps.googleusercontent.com" : "" }) }));
vi.mock("next/headers", () => ({
  headers: async () => new Headers({ host: "askone.test", "x-askone-zoom-host-surface": state.surface, ...(state.origin ? { origin: state.origin } : {}) }),
  cookies: async () => ({ set: (name: string, value: string, options: Record<string, unknown>) => { state.set.push({ name, value, options }); } }),
}));
vi.mock("@/lib/google-id-token", async original => {
  const actual = await original<typeof import("@/lib/google-id-token")>();
  // A fresh verifier (and key cache) per test, so one test's keys never answer for the next.
  return { ...actual, googleIdTokens: { verify: (...args: never[]) => state.verifier!.verify(...args) } };
});
vi.mock("@/lib/zoom-host", async () => {
  class MeetSignInUnavailable extends Error {}
  class MeetSignInSpent extends Error {}
  return { completeMeetSignIn: state.complete, MeetSignInUnavailable, MeetSignInSpent,
    hostSurface: async () => (state.surface === "meet" || state.surface === "zoom" ? state.surface : null) };
});
import { createGoogleIdTokenVerifier, googleKeysFromJwks, GoogleKeysUnavailable } from "@/lib/google-id-token";
import { meetHostEnabled, meetSignInClientId, newMeetNonce, readMeetNonce } from "@/lib/google-sign-in";
import { MeetSignInSpent, MeetSignInUnavailable } from "@/lib/zoom-host";
import { POST as nonceRoute } from "@/app/embed/meet/sign-in/nonce/route";
import { POST as signInRoute } from "@/app/embed/meet/sign-in/route";

const b64 = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
function credential(nonce: string, change: Record<string, unknown> = {}) {
  const now = Math.floor(Date.now() / 1000);
  const head = `${b64({ alg: "RS256", kid: KID, typ: "JWT" })}.${b64({ iss: "https://accounts.google.com", aud: CLIENT, azp: CLIENT,
    sub: "110169484474386276334", email: "person@example.com", name: "A Person", iat: now - 5, exp: now + 3595, nonce, ...change })}`;
  return `${head}.${sign("sha256", Buffer.from(head), google.privateKey).toString("base64url")}`;
}
function post(body: unknown, nonceCookie?: string) {
  return new NextRequest("https://askone.test/embed/meet/sign-in", { method: "POST", body: typeof body === "string" ? body : JSON.stringify(body),
    headers: { "content-type": "application/json", ...(nonceCookie ? { cookie: `askone_meet_nonce=${nonceCookie}` } : {}) } });
}
const hostSet = () => state.set.filter(entry => entry.name === "askone_meet_host");
const nonceCleared = () => state.set.some(entry => entry.name === "askone_meet_nonce" && entry.value === "" && entry.options.maxAge === 0);

beforeEach(() => {
  state.enabled = true; state.surface = "meet"; state.origin = "https://askone.test"; state.set = [];
  state.complete.mockReset(); state.complete.mockResolvedValue(undefined);
  state.keys.mockReset(); state.keys.mockImplementation(async () => ({ keys: googleKeysFromJwks({ keys: [{ ...google.publicKey.export({ format: "jwk" }), kid: KID }] }), maxAgeMs: 3600_000 }));
  state.verifier = createGoogleIdTokenVerifier(state.keys) as never;
});

describe("the Meet sign-in nonce cookie", () => {
  it("holds 32 random bytes for an hour, signed, and reads back only intact and unexpired", () => {
    const now = Date.now();
    const { nonce, cookie, expiresAt } = newMeetNonce(now);
    expect(nonce).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(expiresAt).toBe(now + 3600_000);
    expect(readMeetNonce(cookie, now)).toEqual({ nonce, expiresAt });
    expect(newMeetNonce(now).nonce).not.toBe(nonce);
    expect(readMeetNonce(cookie, expiresAt)).toBeNull();
    const [body, signature] = cookie.split(".");
    // A browser cannot choose its nonce: re-signing is impossible without the key.
    const forged = Buffer.from(JSON.stringify({ v: 1, nonce: "A".repeat(43), exp: now + 3600_000 })).toString("base64url");
    expect(readMeetNonce(`${forged}.${signature}`, now)).toBeNull();
    expect(readMeetNonce(`${body}.${"A".repeat(43)}`, now)).toBeNull();
    for (const value of [undefined, "", "x", `${body}.${signature}.x`, "y".repeat(600)]) expect(readMeetNonce(value, now)).toBeNull();
  });
  it("is configured by the public client ID alone", () => {
    expect(meetSignInClientId()).toBe(CLIENT);
    expect(meetHostEnabled()).toBe(true);
    state.enabled = false;
    expect(meetSignInClientId()).toBeNull();
    expect(meetHostEnabled()).toBe(false);
  });
});

describe("POST /embed/meet/sign-in/nonce", () => {
  it("hands the panel a nonce and keeps it in an HttpOnly, partitioned cookie only the sign-in route receives", async () => {
    const response = await nonceRoute();
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    const body = await response.json();
    const [cookie] = state.set;
    expect(cookie.name).toBe("askone_meet_nonce");
    expect(cookie.options).toEqual({ httpOnly: true, secure: true, sameSite: "none", partitioned: true, path: "/embed/meet/sign-in", maxAge: 3600 });
    expect(readMeetNonce(cookie.value)?.nonce).toBe(body.nonce);
    expect(body.expiresIn).toBeGreaterThan(3590);
    expect(Object.keys(body).sort()).toEqual(["expiresIn", "nonce"]);
  });
  it.each([["another site", "https://evil.example"], ["no Origin", null]])("refuses %s and sets nothing", async (_label, origin) => {
    state.origin = origin;
    expect((await nonceRoute()).status).toBe(403);
    expect(state.set).toEqual([]);
  });
  it("is unavailable while Meet sign-in is unconfigured, and off the Meet surface", async () => {
    state.enabled = false;
    expect((await nonceRoute()).status).toBe(404);
    state.enabled = true; state.surface = "zoom";
    expect((await nonceRoute()).status).toBe(404);
    expect(state.set).toEqual([]);
  });
});

describe("POST /embed/meet/sign-in", () => {
  const minted = () => newMeetNonce();

  it("accepts Google's token for this browser's nonce, spends it once and clears it, keeping only the subject", async () => {
    const { nonce, cookie, expiresAt } = minted();
    const token = credential(nonce);
    const response = await signInRoute(post({ credential: token }, cookie));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ status: "signed-in" });
    const tokenExpiry = JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString()).exp * 1000;
    expect(state.complete).toHaveBeenCalledExactlyOnceWith("110169484474386276334", nonce, Math.min(tokenExpiry, expiresAt));
    // Nothing but the subject reaches the post-verification path.
    expect(JSON.stringify(state.complete.mock.calls)).not.toMatch(/example\.com|Person/);
    expect(nonceCleared()).toBe(true);
  });

  it("refuses a token minted for another nonce: another browser's sign-in, or a credential without the cookie", async () => {
    const mine = minted(), theirs = minted();
    const response = await signInRoute(post({ credential: credential(theirs.nonce) }, mine.cookie));
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ status: "refused" });
    // A replay from a browser that never held the nonce cookie.
    const replay = await signInRoute(post({ credential: credential(mine.nonce) }));
    expect(replay.status).toBe(401);
    expect(await replay.json()).toEqual({ status: "expired" });
    expect(state.complete).not.toHaveBeenCalled();
    expect(hostSet()).toEqual([]);
  });

  it.each([
    ["another client's audience", { aud: "other.apps.googleusercontent.com", azp: "other.apps.googleusercontent.com" }],
    ["another issuer", { iss: "https://evil.example" }],
    ["an expired token", { exp: Math.floor(Date.now() / 1000) - 1 }],
    ["no nonce", { nonce: undefined }],
  ])("refuses %s and spends the nonce", async (_label, change) => {
    const { nonce, cookie } = minted();
    const response = await signInRoute(post({ credential: credential(nonce, change) }, cookie));
    expect(response.status).toBe(401);
    expect(state.complete).not.toHaveBeenCalled();
    expect(nonceCleared()).toBe(true);
  });

  it("refuses a forged signature and an unsigned token", async () => {
    const { nonce, cookie } = minted();
    const [head, payload] = credential(nonce).split(".");
    const other = generateKeyPairSync("rsa", { modulusLength: 2048 });
    const forged = `${head}.${payload}.${sign("sha256", Buffer.from(`${head}.${payload}`), other.privateKey).toString("base64url")}`;
    expect((await signInRoute(post({ credential: forged }, cookie))).status).toBe(401);
    const unsigned = `${b64({ alg: "none" })}.${payload}.`;
    expect((await signInRoute(post({ credential: unsigned }, cookie))).status).toBe(401);
    expect(state.complete).not.toHaveBeenCalled();
  });

  it("refuses an expired or tampered nonce cookie before asking Google for keys", async () => {
    const { nonce, cookie } = newMeetNonce(Date.now() - 3601_000);
    const expired = await signInRoute(post({ credential: credential(nonce) }, cookie));
    expect(expired.status).toBe(401);
    expect(await expired.json()).toEqual({ status: "expired" });
    expect((await signInRoute(post({ credential: credential(nonce) }, `${cookie}x`))).status).toBe(401);
    expect(state.keys).not.toHaveBeenCalled();
  });

  it("reports a replay the database caught as used", async () => {
    state.complete.mockRejectedValue(new MeetSignInSpent("meet_sign_in_spent"));
    const { nonce, cookie } = minted();
    const response = await signInRoute(post({ credential: credential(nonce) }, cookie));
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ status: "used" });
    expect(nonceCleared()).toBe(true);
  });

  it("is refused from another site, with nothing read or cleared", async () => {
    const { nonce, cookie } = minted();
    for (const origin of ["https://evil.example", "null", null]) {
      state.origin = origin;
      const response = await signInRoute(post({ credential: credential(nonce) }, cookie));
      expect(response.status, String(origin)).toBe(403);
    }
    expect(state.set).toEqual([]);
    expect(state.keys).not.toHaveBeenCalled();
  });

  it("refuses a malformed body without spending the nonce", async () => {
    const { cookie } = minted();
    for (const body of ["not json", {}, { credential: "" }, { credential: 42 }, { credential: "a.b.c", extra: 1 }, { credential: "x".repeat(8193) }, { credential: "x".repeat(40_000) }]) {
      expect((await signInRoute(post(body, cookie))).status, JSON.stringify(body).slice(0, 40)).toBe(400);
    }
    expect(state.set).toEqual([]);
  });

  it("asks the person to retry, keeping the nonce, when Google's keys cannot be fetched", async () => {
    state.keys.mockRejectedValue(new GoogleKeysUnavailable("google_keys_unreachable"));
    const { nonce, cookie } = minted();
    const response = await signInRoute(post({ credential: credential(nonce) }, cookie));
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ status: "retry" });
    expect(state.set).toEqual([]);
  });

  it("is unavailable while unconfigured, and when the host surface refuses", async () => {
    const { nonce, cookie } = minted();
    state.enabled = false;
    expect((await signInRoute(post({ credential: credential(nonce) }, cookie))).status).toBe(404);
    state.enabled = true;
    state.complete.mockRejectedValue(new MeetSignInUnavailable("meet_sign_in_unavailable"));
    const refused = await signInRoute(post({ credential: credential(nonce) }, cookie));
    expect(refused.status).toBe(404);
    expect(await refused.json()).toEqual({ status: "unavailable" });
  });
});
