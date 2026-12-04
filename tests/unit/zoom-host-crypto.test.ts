import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { hashZoomKeepTicket, hashZoomStartActor, hashZoomUser, mintZoomKeepTicket, readZoomHostCookie, signZoomHostCookie } from "@/lib/zoom-host-crypto";
import { readVisitorToken, signVisitorToken } from "@/lib/visitor-token";
import { ZOOM_CLOSED_RETENTION_SECONDS, ZOOM_HOST_COOKIE_MAX_AGE, ZOOM_OPEN_MAX_SECONDS, zoomHostCookieOptions } from "@/lib/zoom-policy";
import { zoomStartIp } from "@/lib/zoom-start-ip";

const now = Date.UTC(2026, 9, 1, 12), cookieKey = "fixed-cookie-secret-".repeat(3), pepper = "fixed-pepper-".repeat(4);
const a = hashZoomUser("zoom-a", pepper), b = hashZoomUser("zoom-b", pepper);
describe("Zoom host credential", () => {
  it("contains only a keyed identity and a bounded signed lifetime", () => {
    const cookie = signZoomHostCookie(a, cookieKey, now);
    expect(readZoomHostCookie(cookie, cookieKey, now)).toEqual({ v: 1, userHash: a, issuedAt: now, expiresAt: now + ZOOM_HOST_COOKIE_MAX_AGE * 1000 });
    const body = Buffer.from(cookie.split(".")[0], "base64url").toString();
    expect(body).not.toContain("zoom-a"); expect(body).not.toContain(pepper);
    expect(a).toMatch(/^[a-f0-9]{64}$/);
    expect(hashZoomUser("zoom-a", pepper)).toBe(a);
    expect(hashZoomUser("zoom-a", "a-different-pepper")).not.toBe(a);
  });
  it("rejects forged, malformed, wrong-key and expired credentials", () => {
    const cookie = signZoomHostCookie(a, cookieKey, now);
    const [body, signature] = cookie.split(".");
    const forged = Buffer.from(Buffer.from(body, "base64url").toString().replace(a, b)).toString("base64url");
    for (const invalid of [undefined, "", `${forged}.${signature}`, `${body}.${"x".repeat(43)}`, cookie + ".extra", "x".repeat(513)]) {
      expect(readZoomHostCookie(invalid, cookieKey, now)).toBeNull();
    }
    expect(readZoomHostCookie(cookie, "a-different-cookie-key", now)).toBeNull();
    expect(readZoomHostCookie(cookie, cookieKey, now + ZOOM_HOST_COOKIE_MAX_AGE * 1000)).toBeNull();
    expect(readZoomHostCookie(cookie, cookieKey, now - 31_000)).toBeNull();
  });
  it("another user's valid credential remains that user's, never this user's", () => {
    const other = readZoomHostCookie(signZoomHostCookie(b, cookieKey, now), cookieKey, now);
    expect(other?.userHash).toBe(b); expect(other?.userHash).not.toBe(a);
  });
  it("domain-separates visitor and host credentials", () => {
    expect(readZoomHostCookie(signVisitorToken(a, cookieKey), cookieKey, now)).toBeNull();
    expect(readVisitorToken(signZoomHostCookie(a, cookieKey, now), cookieKey)).toBeNull();
  });
  it("uses the embedded cookie policy on Zoom paths alone", () => {
    expect(zoomHostCookieOptions).toMatchObject({ httpOnly: true, sameSite: "none", secure: true, partitioned: true, path: "/embed/zoom" });
  });
});

describe("daily Zoom start actors", () => {
  it("changes with the UTC day, kind, actor and pepper", () => {
    const first = hashZoomStartActor(a, "2026-10-01", "user", pepper);
    expect(first).toMatch(/^[0-9a-f]{64}$/); expect(first).not.toBe(a);
    expect(hashZoomStartActor(a, "2026-10-01", "user", pepper)).toBe(first);
    for (const changed of [hashZoomStartActor(a, "2026-10-02", "user", pepper),
      hashZoomStartActor(a, "2026-10-01", "ip", pepper), hashZoomStartActor(b, "2026-10-01", "user", pepper),
      hashZoomStartActor(a, "2026-10-01", "user", "different-pepper")]) expect(changed).not.toBe(first);
  });
  it("accepts only the platform connection IP or the local harness default", () => {
    expect(zoomStartIp(new Headers({ "x-forwarded-for": "203.0.113.4", "cf-connecting-ip": "203.0.113.4" }), "https://askone.org")).toBeNull();
    expect(zoomStartIp(new Headers({ "x-nf-client-connection-ip": "203.0.113.4" }), "https://askone.org")).toBe("203.0.113.4");
    expect(zoomStartIp(new Headers({ "x-nf-client-connection-ip": "garbled" }), "https://askone.org")).toBeNull();
    expect(zoomStartIp(new Headers(), "http://localhost:3101")).toBe("127.0.0.1");
    expect(zoomStartIp(new Headers({ "x-nf-client-connection-ip": "2001:0db8:0:0::1" }), "https://askone.org")).toBe("2001:db8::1");
    expect(zoomStartIp(new Headers({ "x-nf-client-connection-ip": "::ffff:203.0.113.4" }), "https://askone.org")).toBe("203.0.113.4");
    // Cloudflare's header counts only when the deployment opts into it, and
    // then Netlify's no longer does: exactly one header is ever trusted.
    const tunnel = new Headers({ "cf-connecting-ip": "198.51.100.7", "x-nf-client-connection-ip": "203.0.113.4" });
    expect(zoomStartIp(tunnel, "https://example.trycloudflare.com", "cf-connecting-ip")).toBe("198.51.100.7");
    expect(zoomStartIp(new Headers({ "x-nf-client-connection-ip": "203.0.113.4" }), "https://example.trycloudflare.com", "cf-connecting-ip")).toBeNull();
  });
});

describe("keep bearer tickets", () => {
  it("mints unguessable, single-display secrets and stores a one-way hash", () => {
    const ticket = mintZoomKeepTicket(), hash = hashZoomKeepTicket(ticket);
    expect(ticket).toMatch(/^[A-Za-z0-9_-]{43}$/); expect(mintZoomKeepTicket()).not.toBe(ticket);
    expect(hash).toMatch(/^[a-f0-9]{64}$/); expect(hash).not.toBe(ticket);
    expect(hashZoomKeepTicket(ticket)).toBe(hash);
    for (const malformed of ["", "a", ticket + "extra", "!".repeat(43)]) expect(hashZoomKeepTicket(malformed)).toBeNull();
  });
});

it("keeps anonymous retention under Zoom's ten-day uninstall deadline, including scheduler delay", () => {
  expect(ZOOM_OPEN_MAX_SECONDS + ZOOM_CLOSED_RETENTION_SECONDS + 15 * 60).toBeLessThan(10 * 86_400);
  const sql = readFileSync("supabase/migrations/20261003120001_anonymous_room_48_hours.sql", "utf8");
  const hours = Number(/v_open_max interval := interval '(\d+) hours'/.exec(sql)?.[1]);
  const days = Number(/v_closed_retention interval := interval '(\d+) days'/.exec(sql)?.[1]);
  expect(hours * 3600).toBe(ZOOM_OPEN_MAX_SECONDS); expect(days * 86_400).toBe(ZOOM_CLOSED_RETENTION_SECONDS);
});

describe("Google Meet host credential", () => {
  const meetA = hashZoomUser("google:subject-a", pepper);
  it("lives 30 days, on its own key, and is never read as a Zoom credential or the reverse", () => {
    const meet = signZoomHostCookie(meetA, cookieKey, now, "meet");
    expect(readZoomHostCookie(meet, cookieKey, now, "meet")).toMatchObject({ userHash: meetA, expiresAt: now + 30 * 86_400_000 });
    expect(readZoomHostCookie(meet, cookieKey, now)).toBeNull();
    expect(readZoomHostCookie(signZoomHostCookie(meetA, cookieKey, now), cookieKey, now, "meet")).toBeNull();
    expect(readZoomHostCookie(meet, cookieKey, now + 30 * 86_400_000, "meet")).toBeNull();
  });
  it("namespaces Google, Zoom and ChatGPT identities apart", () => {
    expect(new Set([hashZoomUser("google:123", pepper), hashZoomUser("123", pepper), hashZoomUser("chatgpt:123", pepper)]).size).toBe(3);
  });
});
