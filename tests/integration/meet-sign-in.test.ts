import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { generateKeyPairSync, sign } from "node:crypto";
import { NextRequest } from "next/server";
import { REASON_TO_SKIP, SERVER } from "./support/project";

const request = vi.hoisted(() => ({ surface: "meet", cookies: new Map<string, string>(), set: [] as { name: string; value: string; options: Record<string, unknown> }[] }));
const keys = vi.hoisted(() => ({ load: null as null | (() => Promise<unknown>) }));
vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({
  headers: async () => new Headers({ "x-askone-zoom-host-surface": request.surface, origin: "https://askone.test", host: "askone.test" }),
  cookies: async () => ({ get: (name: string) => request.cookies.has(name) ? { value: request.cookies.get(name)! } : undefined,
    set: (name: string, value: string, options: Record<string, unknown>) => { request.set.push({ name, value, options }); } }),
}));
vi.mock("@/lib/db", () => ({ db: () => SERVER }));
vi.mock("@/lib/env", () => ({ env: () => ({ APP_URL: "https://askone.test", GOOGLE_OAUTH_CLIENT_ID: "client.apps.googleusercontent.com",
  PARTICIPANT_COOKIE_SECRET: "meet-integration-cookie-key-".repeat(3), API_TOKEN_PEPPER: "meet-integration-pepper-".repeat(3) }) }));
// The real verifier, against a key made here instead of Google's.
vi.mock("@/lib/google-id-token", async original => {
  const actual = await original<typeof import("@/lib/google-id-token")>();
  return { ...actual, googleIdTokens: actual.createGoogleIdTokenVerifier(() => keys.load!() as never) };
});
import { googleKeysFromJwks } from "@/lib/google-id-token";
import { newMeetNonce } from "@/lib/google-sign-in";
import { completeMeetSignIn, currentZoomHost, MeetSignInSpent, MeetSignInUnavailable } from "@/lib/zoom-host";
import { hashMeetSignIn, hashZoomUser, readZoomHostCookie } from "@/lib/zoom-host-crypto";
import { POST as signInRoute } from "@/app/embed/meet/sign-in/route";

// Real dev Postgres for the spent-nonce row in `meet_sign_ins` and the
// anonymous workspace lookup; real route, verifier and cookie signing.
// Fake: the Next request plumbing (surface header, cookie jar) and Google's
// key set — tokens are signed with a local key the verifier is given instead.
const cookieKey = "meet-integration-cookie-key-".repeat(3), pepper = "meet-integration-pepper-".repeat(3);
const google = generateKeyPairSync("rsa", { modulusLength: 2048 });
keys.load = async () => ({ keys: googleKeysFromJwks({ keys: [{ ...google.publicKey.export({ format: "jwk" }), kid: "k1" }] }), maxAgeMs: 3600_000 });
const b64 = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
function credential(nonce: string, sub: string) {
  const now = Math.floor(Date.now() / 1000);
  const head = `${b64({ alg: "RS256", kid: "k1" })}.${b64({ iss: "accounts.google.com", aud: "client.apps.googleusercontent.com",
    sub, email: "host@example.com", name: "A Host", picture: "https://example.com/p.png", iat: now, exp: now + 3600, nonce })}`;
  return `${head}.${sign("sha256", Buffer.from(head), google.privateKey).toString("base64url")}`;
}
const post = (token: string, nonceCookie: string) => new NextRequest("https://askone.test/embed/meet/sign-in", { method: "POST",
  body: JSON.stringify({ credential: token }), headers: { "content-type": "application/json", cookie: `askone_meet_nonce=${nonceCookie}` } });

describe.skipIf(REASON_TO_SKIP)("Google Meet host sign-in with Google Identity Services", () => {
  const spent: string[] = [];
  beforeAll(() => { vi.stubEnv("ZOOM_CLIENT_SECRET", ""); });
  afterAll(async () => {
    vi.unstubAllEnvs();
    const hashes = spent.map(nonce => hashMeetSignIn(nonce)!);
    if (hashes.length) expect((await SERVER.from("meet_sign_ins").delete().in("request_hash", hashes)).error).toBeNull();
  });
  beforeEach(() => { request.surface = "meet"; request.cookies.clear(); request.set = []; });
  const mint = () => { const minted = newMeetNonce(); spent.push(minted.nonce); return minted; };

  it("turns a verified credential into exactly the Meet host cookie the pop-up sign-in issued, for the same google:<sub> hash", async () => {
    const { nonce, cookie } = mint();
    const response = await signInRoute(post(credential(nonce, "google-subject-1"), cookie));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ status: "signed-in" });
    const host = request.set.find(entry => entry.name === "askone_meet_host")!;
    // The cookie the L5 pop-up's poll set: same name, attributes, signing key
    // and identity derivation, so a host who signed in before finds their rooms.
    expect(host.options).toEqual({ path: "/embed/meet", partitioned: true, sameSite: "none", httpOnly: true, secure: true, maxAge: 30 * 24 * 60 * 60 });
    const expected = hashZoomUser("google:google-subject-1", pepper);
    expect(readZoomHostCookie(host.value, cookieKey, Date.now(), "meet")?.userHash).toBe(expected);
    expect(readZoomHostCookie(host.value, cookieKey)).toBeNull();
    // The nonce is cleared in this browser and spent in the database: only its
    // hash, nothing about the person, and gone when the pair could not be replayed anyway.
    expect(request.set.find(entry => entry.name === "askone_meet_nonce")).toMatchObject({ value: "", options: { maxAge: 0 } });
    const row = await SERVER.from("meet_sign_ins").select("request_hash,user_hash,ip_hash,expires_at").eq("request_hash", hashMeetSignIn(nonce)!).single();
    expect(row.data).toMatchObject({ request_hash: hashMeetSignIn(nonce), user_hash: null, ip_hash: null });
    expect(Date.parse(row.data!.expires_at)).toBeLessThanOrEqual(Date.now() + 3600_000);
    // The Meet surface now recognises the host; before any start there is no workspace.
    request.cookies.set("askone_meet_host", host.value);
    expect(await currentZoomHost()).toEqual({ userHash: expected, workspaceId: null });
    request.surface = "zoom";
    expect(await currentZoomHost()).toBeNull();
  });

  it("refuses a replay of the same credential and nonce cookie: one sign-in per nonce, even for whoever copied both", async () => {
    const { nonce, cookie } = mint();
    const token = credential(nonce, "google-subject-2");
    expect((await signInRoute(post(token, cookie))).status).toBe(200);
    request.set = [];
    const replay = await signInRoute(post(token, cookie));
    expect(replay.status).toBe(409);
    expect(await replay.json()).toEqual({ status: "used" });
    expect(request.set.filter(entry => entry.name === "askone_meet_host")).toEqual([]);
  });

  it("spends nothing and sets nothing off the Meet surface", async () => {
    const { nonce } = mint();
    request.surface = "zoom";
    await expect(completeMeetSignIn("google-subject-3", nonce, Date.now() + 60_000)).rejects.toBeInstanceOf(MeetSignInUnavailable);
    expect((await SERVER.from("meet_sign_ins").select("request_hash").eq("request_hash", hashMeetSignIn(nonce)!)).data).toEqual([]);
    expect(request.set).toEqual([]);
  });

  it("refuses a nonce whose replay window has already closed", async () => {
    const { nonce } = mint();
    await expect(completeMeetSignIn("google-subject-4", nonce, Date.now() - 1)).rejects.toBeInstanceOf(MeetSignInSpent);
    expect(request.set).toEqual([]);
  });
  // Deny-all to every key but the server's is the catalog suite's job
  // (`schema-catalog.test.ts` lists `meet_sign_ins`).
});
