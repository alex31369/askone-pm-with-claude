import { NextRequest, NextResponse } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { refreshZoomHostCookie, setZoomHostCookie } from "@/lib/zoom-host-cookie";
import { hashZoomUser, readZoomHostCookie, signZoomHostCookie } from "@/lib/zoom-host-crypto";
import { ZOOM_HOST_COOKIE, ZOOM_TEST_HOST_UID } from "@/lib/zoom-policy";
import { encryptZoomContext, TEST_ZOOM_CLIENT_SECRET } from "../support/zoom-context";

const now = Date.UTC(2026, 9, 1, 12), pepper = "unit-zoom-pepper-".repeat(3), key = "unit-zoom-cookie-key-".repeat(3);
const payload = { uid: "zoom-owner-a", typ: "meeting", ts: now - 1000, exp: now + 120_000 };
const a = signZoomHostCookie(hashZoomUser(payload.uid, pepper), key, now);
beforeEach(() => {
  vi.useFakeTimers(); vi.setSystemTime(now);
  vi.stubEnv("ZOOM_CLIENT_SECRET", TEST_ZOOM_CLIENT_SECRET);
  vi.stubEnv("ZOOM_TEST_HOST_ENABLED", "0");
  vi.stubEnv("API_TOKEN_PEPPER", pepper); vi.stubEnv("PARTICIPANT_COOKIE_SECRET", key);
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); });

// Real Next request/response jars, cryptography and cookie attributes. No
// running Next server, Zoom SDK, Clerk or database (bootstrap writes no row).
describe("Zoom Home credential refresh", () => {
  it.each([undefined, "", "0"])("ignores the test parameter unless explicitly enabled (%s)", flag => {
    vi.stubEnv("ZOOM_TEST_HOST_ENABLED", flag);
    const request = new NextRequest("https://askone.test/embed/zoom?zoom_test=1", { headers: { cookie: `${ZOOM_HOST_COOKIE}=${a}` } });
    const forwarded = new Headers(request.headers);
    expect(refreshZoomHostCookie(request, forwarded)).toBeUndefined();
    expect(forwarded.get("cookie")).toContain(a);
    const response = NextResponse.next(); setZoomHostCookie(response, undefined);
    expect(response.headers.get("set-cookie")).toBeNull();
  });
  it("issues the ordinary signed credential for the static identity without a Zoom secret", () => {
    vi.stubEnv("ZOOM_TEST_HOST_ENABLED", "1"); vi.stubEnv("ZOOM_CLIENT_SECRET", "");
    const request = new NextRequest("https://askone.test/embed/zoom?zoom_test=1", { headers: { cookie: "askone_embed_visitor=untouched" } });
    const forwarded = new Headers(request.headers);
    const value = refreshZoomHostCookie(request, forwarded);
    expect(ZOOM_TEST_HOST_UID).toContain(":");
    expect(readZoomHostCookie(value!, key, now)?.userHash).toBe(hashZoomUser(ZOOM_TEST_HOST_UID, pepper));
    expect(forwarded.get("cookie")).toContain(`${ZOOM_HOST_COOKIE}=${value}`);
    expect(forwarded.get("cookie")).toContain("askone_embed_visitor=untouched");
    const response = NextResponse.next(); setZoomHostCookie(response, value);
    expect(response.cookies.get(ZOOM_HOST_COOKIE)).toMatchObject({ path: "/embed/zoom", httpOnly: true,
      sameSite: "none", secure: true, partitioned: true, maxAge: 21_600 });
  });
  it("never derives another identity from a parameter value, repeats, or extra selectors", () => {
    vi.stubEnv("ZOOM_TEST_HOST_ENABLED", "1");
    const identities = new Set(["zoom_test=1", "zoom_test=another-user", "zoom_test=", "zoom_test=0",
      "zoom_test=1&zoom_test=2", "zoom_test=1&uid=another-user&workspace_id=other"].map(query => {
      const request = new NextRequest(`https://askone.test/embed/zoom?${query}`);
      return readZoomHostCookie(refreshZoomHostCookie(request, new Headers(request.headers))!, key, now)?.userHash;
    }));
    expect([...identities]).toEqual([hashZoomUser(ZOOM_TEST_HOST_UID, pepper)]);
  });
  it("requires the parameter on a full Home GET even when the flag is on", () => {
    vi.stubEnv("ZOOM_TEST_HOST_ENABLED", "1");
    for (const request of [new NextRequest("https://askone.test/embed/zoom"),
      new NextRequest("https://askone.test/embed/zoom?zoom_test=1", { method: "POST" }),
      new NextRequest("https://askone.test/embed/zoom?zoom_test=1", { headers: { rsc: "1" } }),
      new NextRequest("https://askone.test/embed/zoom?zoom_test=1", { headers: { "next-router-state-tree": "[]" } }),
      new NextRequest("https://askone.test/embed/zoom/stage?code=ABC234&zoom_test=1"),
      new NextRequest("https://askone.test/embed/meet?zoom_test=1")]) {
      expect(refreshZoomHostCookie(request, new Headers(request.headers))).toBeUndefined();
    }
  });
  it("uses a valid real Zoom header instead of the test parameter", () => {
    vi.stubEnv("ZOOM_TEST_HOST_ENABLED", "1");
    const request = new NextRequest("https://askone.test/embed/zoom?zoom_test=1", { headers: {
      "x-zoom-app-context": encryptZoomContext(payload),
    } });
    const value = refreshZoomHostCookie(request, new Headers(request.headers));
    expect(readZoomHostCookie(value!, key, now)?.userHash).toBe(hashZoomUser(payload.uid, pepper));
  });
  it("honours a valid guest header instead of signing in the test host", () => {
    vi.stubEnv("ZOOM_TEST_HOST_ENABLED", "1");
    const request = new NextRequest("https://askone.test/embed/zoom?zoom_test=1", { headers: {
      cookie: `${ZOOM_HOST_COOKIE}=${a}`,
      "x-zoom-app-context": encryptZoomContext({ typ: "meeting", ts: now - 1000, exp: now + 120_000 }),
    } });
    const forwarded = new Headers(request.headers);
    expect(refreshZoomHostCookie(request, forwarded)).toBeNull();
    expect(forwarded.get("cookie") ?? "").not.toContain(ZOOM_HOST_COOKIE);
  });
  it("falls back to the enabled test identity when the supplied Zoom header is invalid", () => {
    vi.stubEnv("ZOOM_TEST_HOST_ENABLED", "1");
    const request = new NextRequest("https://askone.test/embed/zoom?zoom_test=1", { headers: { "x-zoom-app-context": "forged-header" } });
    const value = refreshZoomHostCookie(request, new Headers(request.headers));
    expect(readZoomHostCookie(value!, key, now)?.userHash).toBe(hashZoomUser(ZOOM_TEST_HOST_UID, pepper));
  });
  it("makes the authenticated hash available on this render and later requests", () => {
    const request = new NextRequest("https://askone.test/embed/zoom", { headers: {
      "x-zoom-app-context": encryptZoomContext(payload), cookie: "askone_embed_visitor=untouched; another=value",
    } });
    const headers = new Headers(request.headers);
    const value = refreshZoomHostCookie(request, headers);
    expect(value).toEqual(expect.any(String));
    expect(readZoomHostCookie(value!, key, now)?.userHash).toBe(hashZoomUser(payload.uid, pepper));
    expect(headers.get("cookie")).toContain(`${ZOOM_HOST_COOKIE}=${value}`);
    expect(headers.get("cookie")).toContain("askone_embed_visitor=untouched");
    expect(headers.get("x-zoom-app-context")).toBeNull();
    const response = NextResponse.next(); setZoomHostCookie(response, value);
    expect(response.cookies.get(ZOOM_HOST_COOKIE)).toMatchObject({ value, path: "/embed/zoom", httpOnly: true,
      sameSite: "none", secure: true, partitioned: true, maxAge: 21_600 });
  });
  it("replaces a previous owner's credential with the new authenticated owner", () => {
    const request = new NextRequest("https://askone.test/embed/zoom", { headers: {
      cookie: `${ZOOM_HOST_COOKIE}=${a}`, "x-zoom-app-context": encryptZoomContext({ ...payload, uid: "zoom-owner-b" }),
    } });
    const value = refreshZoomHostCookie(request, new Headers(request.headers));
    expect(readZoomHostCookie(value!, key, now)?.userHash).toBe(hashZoomUser("zoom-owner-b", pepper));
  });
  it("clears an old host credential only for an authenticated Guest Mode context", () => {
      const context = encryptZoomContext({ typ: "meeting", ts: now - 1000, exp: now + 120_000 });
      const headers = new Headers({ cookie: `${ZOOM_HOST_COOKIE}=${a}; askone_embed_visitor=untouched` });
      if (context) headers.set("x-zoom-app-context", context);
      const request = new NextRequest("https://askone.test/embed/zoom", { headers });
      const forwarded = new Headers(request.headers);
      expect(refreshZoomHostCookie(request, forwarded)).toBeNull();
      expect(forwarded.get("cookie")).not.toContain(ZOOM_HOST_COOKIE);
      expect(forwarded.get("cookie")).toContain("askone_embed_visitor=untouched");
      const response = NextResponse.next(); setZoomHostCookie(response, null);
      expect(response.cookies.get(ZOOM_HOST_COOKIE)?.maxAge).toBe(0);
    });
  it.each([undefined, "", "forged-header", encryptZoomContext({ ...payload, exp: now - 1 })])(
    "preserves the credential on ordinary reloads and invalid/expired contexts (%s)", context => {
      const headers = new Headers({ cookie: `${ZOOM_HOST_COOKIE}=${a}` });
      if (context !== undefined) headers.set("x-zoom-app-context", context);
      const request = new NextRequest("https://askone.test/embed/zoom?choose=1", { headers });
      const forwarded = new Headers(request.headers);
      const value = refreshZoomHostCookie(request, forwarded);
      expect(value).toBeUndefined(); expect(forwarded.get("cookie")).toContain(a);
      const response = NextResponse.next(); setZoomHostCookie(response, value);
      expect(response.headers.get("set-cookie")).toBeNull();
    });
  it.each(["/embed/meet", "/embed/zoom/stage?code=ABC234", "/embed/zoom/install", "/r/ABC234", "/rooms"])(
    "does not bootstrap or replace a credential on %s", path => {
      const request = new NextRequest(`https://askone.test${path}`, { headers: {
        cookie: `${ZOOM_HOST_COOKIE}=${a}`, "x-zoom-app-context": encryptZoomContext(payload),
      } });
      const headers = new Headers(request.headers);
      expect(refreshZoomHostCookie(request, headers)).toBeUndefined(); expect(headers.get("cookie")).toContain(a);
    });
  it.each([["rsc", "1"], ["next-router-state-tree", "[]"]])("retains identity through client navigations/polls (%s)", (name, value) => {
    const request = new NextRequest("https://askone.test/embed/zoom", { headers: {
      cookie: `${ZOOM_HOST_COOKIE}=${a}`, [name]: value,
    } });
    const headers = new Headers(request.headers);
    expect(refreshZoomHostCookie(request, headers)).toBeUndefined(); expect(headers.get("cookie")).toContain(a);
  });
  it("leaves the picker untouched with no secret or on POST", () => {
    const request = new NextRequest("https://askone.test/embed/zoom", { headers: { "x-zoom-app-context": encryptZoomContext(payload) } });
    vi.stubEnv("ZOOM_CLIENT_SECRET", "");
    const headers = new Headers(request.headers);
    expect(refreshZoomHostCookie(request, headers)).toBeUndefined(); expect(headers).toEqual(request.headers);
    const response = NextResponse.next(); setZoomHostCookie(response, undefined);
    expect(response.headers.get("set-cookie")).toBeNull();
    vi.stubEnv("ZOOM_CLIENT_SECRET", TEST_ZOOM_CLIENT_SECRET);
    expect(refreshZoomHostCookie(new NextRequest(request.url, { method: "POST" }), headers)).toBeUndefined();
  });
});
