import { afterEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
vi.mock("server-only", () => ({}));
import { refreshMeetHostCookie } from "@/lib/zoom-host-cookie";
import { hashZoomUser, readZoomHostCookie, signZoomHostCookie } from "@/lib/zoom-host-crypto";

/* The Meet host cookie slides: a full Meet panel load re-signs a valid one for
   another 30 days. It is minted only by `/embed/meet/sign-in`, never here. */
const key = "slide-cookie-secret-".repeat(3), user = hashZoomUser("google:sub", "slide-pepper-".repeat(3));
const load = (cookie?: string, path = "/embed/meet", headers: Record<string, string> = {}) =>
  new NextRequest(`https://askone.test${path}`, { headers: { ...headers, ...(cookie ? { cookie: `askone_meet_host=${cookie}` } : {}) } });

describe("the sliding Meet host cookie", () => {
  afterEach(() => vi.unstubAllEnvs());
  // The client ID alone configures Meet sign-in; Google Identity Services has no secret.
  const configure = () => { vi.stubEnv("PARTICIPANT_COOKIE_SECRET", key); vi.stubEnv("GOOGLE_OAUTH_CLIENT_ID", "id"); vi.stubEnv("GOOGLE_OAUTH_CLIENT_SECRET", ""); };
  it("re-signs a valid cookie for a fresh 30 days on a full panel load", () => {
    configure();
    const old = signZoomHostCookie(user, key, Date.now() - 20 * 86_400_000, "meet");
    const fresh = refreshMeetHostCookie(load(old))!;
    expect(readZoomHostCookie(fresh, key, Date.now(), "meet")?.userHash).toBe(user);
    expect(readZoomHostCookie(fresh, key, Date.now() + 25 * 86_400_000, "meet")).not.toBeNull();
  });
  it("never mints one, never slides a Zoom cookie, and ignores client navigations, other paths and an unconfigured sign-in", () => {
    configure();
    expect(refreshMeetHostCookie(load())).toBeUndefined();
    expect(refreshMeetHostCookie(load(signZoomHostCookie(user, key)))).toBeUndefined();
    const valid = signZoomHostCookie(user, key, Date.now(), "meet");
    expect(refreshMeetHostCookie(load(valid, "/embed/meet", { rsc: "1" }))).toBeUndefined();
    expect(refreshMeetHostCookie(load(valid, "/embed/zoom"))).toBeUndefined();
    expect(refreshMeetHostCookie(load(valid))).not.toBeUndefined();
    for (const unset of ["", "   "]) {
      vi.stubEnv("GOOGLE_OAUTH_CLIENT_ID", unset);
      expect(refreshMeetHostCookie(load(valid))).toBeUndefined();
    }
  });
});
