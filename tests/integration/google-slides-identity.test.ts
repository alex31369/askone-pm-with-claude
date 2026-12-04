import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { generateKeyPairSync, randomUUID, sign } from "node:crypto";
import { REASON_TO_SKIP, SERVER } from "./support/project";

const browser = vi.hoisted(() => ({ cookies: new Map<string, string>(),
  set: [] as { name: string; value: string; options: Record<string, unknown> }[] }));
const keys = vi.hoisted(() => ({ load: null as null | (() => Promise<unknown>) }));
vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({
  headers: async () => new Headers({ "x-askone-zoom-host-surface": "meet", origin: "https://askone.test",
    host: "askone.test", "x-nf-client-connection-ip": "198.51.100.192" }),
  cookies: async () => ({ get: (name: string) => browser.cookies.has(name) ? { value: browser.cookies.get(name)! } : undefined,
    set: (name: string, value: string, options: Record<string, unknown>) => {
      browser.set.push({ name, value, options }); browser.cookies.set(name, value);
    } }),
}));
vi.mock("@/lib/db", () => ({ db: () => SERVER }));
vi.mock("@/lib/env", () => ({ env: () => ({ APP_URL: "https://askone.test", GOOGLE_OAUTH_CLIENT_ID: "meet-web.apps.googleusercontent.com",
  GOOGLE_SLIDES_OAUTH_CLIENT_ID: "slides-addon.apps.googleusercontent.com",
  GOOGLE_SLIDES_SERVICE_ACCOUNT_EMAIL: "deployment@example.iam.gserviceaccount.com",
  PARTICIPANT_COOKIE_SECRET: "slides-identity-cookie-key-".repeat(3), API_TOKEN_PEPPER: "slides-identity-pepper-".repeat(3),
  TRUSTED_CLIENT_IP_HEADER: "" }) }));
// Only Google's key endpoint is replaced: both Slides tokens run through the
// same real verifier used by Meet, with real RSA signatures made locally.
vi.mock("@/lib/google-id-token", async original => {
  const actual = await original<typeof import("@/lib/google-id-token")>();
  return { ...actual, googleIdTokens: actual.createGoogleIdTokenVerifier(() => keys.load!() as never) };
});
import { googleKeysFromJwks } from "@/lib/google-id-token";
import { newMeetNonce } from "@/lib/google-sign-in";
import { completeMeetSignIn, currentZoomHost, startZoomRoom, closeZoomRoom, zoomHostPanel } from "@/lib/zoom-host";
import { hashMeetSignIn, hashZoomUser, readZoomHostCookie } from "@/lib/zoom-host-crypto";
import { POST as slidesRoute } from "@/app/api/slides/events/route";

// Real development Postgres, completeMeetSignIn's nonce spend and cookie,
// Meet start/close functions, and authenticated Slides POST handler. Faked:
// Next's request plumbing/configuration and Google's public key service only.
// No Google API calls or deck grant are involved. This suite is authored for
// a later DB gate; authoring/collection alone does not establish that it passed.
const pepper = "slides-identity-pepper-".repeat(3), cookieKey = "slides-identity-cookie-key-".repeat(3);
const endpoint = "https://askone.test/api/slides/events";
const google = generateKeyPairSync("rsa", { modulusLength: 2048 });
keys.load = async () => ({ keys: googleKeysFromJwks({ keys: [{ ...google.publicKey.export({ format: "jwk" }), kid: "slides-identity-key" }] }), maxAgeMs: 3600_000 });
const b64 = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
function token(aud: string, sub: string, email: string) {
  const now = Math.floor(Date.now() / 1000);
  const head = `${b64({ alg: "RS256", kid: "slides-identity-key" })}.${b64({ iss: "https://accounts.google.com", aud, sub,
    email, email_verified: true, name: "Google Host", iat: now, exp: now + 3600 })}`;
  return `${head}.${sign("sha256", Buffer.from(head), google.privateKey).toString("base64url")}`;
}
function slidesRequest(sub: string, parameters: Record<string, string>) {
  return new Request(endpoint, { method: "POST", headers: { "content-type": "application/json",
    authorization: `Bearer ${token(endpoint, "deployment-system-subject", "deployment@example.iam.gserviceaccount.com")}` },
    body: JSON.stringify({ commonEventObject: { hostApp: "SLIDES", platform: "WEB", parameters, timeZone: { id: "UTC" } },
      authorizationEventObject: { userIdToken: token("slides-addon.apps.googleusercontent.com", sub, "host@example.com") },
      slides: { addonHasFileScopePermission: false } }) });
}

describe.skipIf(REASON_TO_SKIP)("Meet and Slides share Google workspace identity", () => {
  const subject = `slides-identity-${randomUUID()}`;
  const userHash = hashZoomUser(`google:${subject}`, pepper);
  const requestIds: string[] = [];
  const nonceHashes: string[] = [];
  beforeAll(() => {
    vi.stubEnv("ZOOM_CLIENT_SECRET", "");
    vi.stubEnv("GOOGLE_SLIDES_OAUTH_CLIENT_ID", "slides-addon.apps.googleusercontent.com");
    vi.stubEnv("GOOGLE_SLIDES_SERVICE_ACCOUNT_EMAIL", "deployment@example.iam.gserviceaccount.com");
  });
  afterAll(async () => {
    vi.unstubAllEnvs();
    // Exact suite-owned identifiers still allow cleanup after a failed assert.
    if (nonceHashes.length) expect((await SERVER.from("meet_sign_ins").delete().in("request_hash", nonceHashes)).error).toBeNull();
    if (requestIds.length) expect((await SERVER.from("zoom_start_usage").delete().in("request_id", requestIds)).error).toBeNull();
    expect((await SERVER.from("workspaces").delete().eq("kind", "zoom").eq("zoom_user_hash", userHash)).error).toBeNull();
    browser.cookies.clear(); browser.set = [];
  });

  it("starts through each surface in one workspace and keeps Slides retries idempotent", async () => {
    const nonce = newMeetNonce(); nonceHashes.push(hashMeetSignIn(nonce.nonce)!);
    await completeMeetSignIn(subject, nonce.nonce, nonce.expiresAt);
    const cookie = browser.set.find(entry => entry.name === "askone_meet_host");
    expect(cookie).toBeDefined();
    expect(readZoomHostCookie(cookie!.value, cookieKey, Date.now(), "meet")?.userHash).toBe(userHash);
    expect(await currentZoomHost()).toEqual({ userHash, workspaceId: null });

    const meetRequestId = randomUUID(); requestIds.push(meetRequestId);
    const meetStart = await startZoomRoom({ requestId: meetRequestId, localTime: "14:05" });
    expect(meetStart.kind).toBe("started");
    if (meetStart.kind !== "started") throw new Error("Meet fixture did not create its room");
    const meetHost = await currentZoomHost();
    expect(meetHost?.workspaceId).toBeTruthy();
    await closeZoomRoom(meetStart.room.code);

    const slidesRequestId = randomUUID(); requestIds.push(slidesRequestId);
    const response = await slidesRoute(slidesRequest(subject, { action: "start", requestId: slidesRequestId, localTime: "12:00" }));
    expect(response.status).toBe(200);
    const payload = await response.text();
    const rooms = await SERVER.from("rooms").select("id,code,workspace_id,status").in("id", requestIds).order("id");
    expect(rooms.error).toBeNull(); expect(rooms.data).toHaveLength(2);
    expect(new Set(rooms.data!.map(room => room.workspace_id))).toEqual(new Set([meetHost!.workspaceId]));
    const slidesRoom = rooms.data!.find(room => room.id === slidesRequestId)!;
    expect(slidesRoom).toMatchObject({ status: "open", workspace_id: meetHost!.workspaceId });
    expect(payload).toContain(slidesRoom.code);
    expect(await currentZoomHost()).toEqual(meetHost);
    expect((await zoomHostPanel(slidesRoom.code)).room.id).toBe(slidesRequestId);

    const replay = await slidesRoute(slidesRequest(subject, { action: "start", requestId: slidesRequestId, localTime: "12:00" }));
    expect(replay.status).toBe(200);
    const workspace = await SERVER.from("workspaces").select("id,kind,zoom_user_hash,clerk_user_id,clerk_org_id").eq("zoom_user_hash", userHash);
    expect(workspace.error).toBeNull(); expect(workspace.data).toEqual([{ id: meetHost!.workspaceId, kind: "zoom",
      zoom_user_hash: userHash, clerk_user_id: null, clerk_org_id: null }]);
    expect(JSON.stringify(workspace.data)).not.toMatch(/host@example|Google Host|slides-identity-/);
    const usage = await SERVER.from("zoom_start_usage").select("request_id").in("request_id", requestIds);
    expect(usage.error).toBeNull(); expect(usage.data).toHaveLength(2);
    const allRooms = await SERVER.from("rooms").select("id").eq("workspace_id", meetHost!.workspaceId!);
    expect(allRooms.error).toBeNull(); expect(allRooms.data).toHaveLength(2);
  });
});
