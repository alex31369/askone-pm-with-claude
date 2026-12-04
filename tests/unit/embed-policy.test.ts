import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest, NextResponse, type NextFetchEvent } from "next/server";
import { unstable_getResponseFromNextConfig } from "next/experimental/testing/server";
import nextConfig from "../../next.config";
import { EMBED_ANCESTORS, EMBED_HEADER, embedCsp, GOOGLE_IDENTITY, isEmbedPath, isMeetSurfacePath, isPublicRoomPath } from "@/lib/embed-policy";
import { ZOOM_HOST_SURFACE_HEADER } from "@/lib/zoom-policy";

const mocks = vi.hoisted(() => ({ clerk: vi.fn(), policy: null as unknown }));
vi.mock("server-only", () => ({})); // Node unit harness, real server cookie/bootstrap logic.
vi.mock("@clerk/nextjs/server", () => ({ clerkMiddleware: (handler: (auth: unknown, request: NextRequest) => NextResponse, options: unknown) => {
  mocks.policy = options;
  return (request: NextRequest) => { mocks.clerk(); return handler(null, request); };
} }));
import proxy from "@/proxy";
import { GET as installed } from "@/app/embed/zoom/install/route";
const event = {} as NextFetchEvent;
beforeEach(() => { mocks.clerk.mockClear(); vi.stubEnv("ZOOM_CLIENT_SECRET", ""); });
afterEach(() => vi.unstubAllEnvs());

describe("the iframe boundary", () => {
  it("drops installation query credentials without accepting them as identity or room state", () => {
    const response = installed(new NextRequest("https://askone.example/embed/zoom/install?code=oauth-secret&state=untrusted"));
    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe("https://askone.example/embed/zoom");
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(response.headers.get("referrer-policy")).toBe("no-referrer");
  });
  it.each(["/embed/meet", "/embed/zoom", "/embed/meet/stage?code=ABC123", "/embed/r/ABC123/participate", "/embed/visitor"])("opens only the vendor ancestor list on %s and never calls Clerk", async path => {
    const url = `https://askone.example${path}`;
    const configured = await unstable_getResponseFromNextConfig({ url, nextConfig });
    expect(configured.headers.get("x-frame-options")).toBeNull();
    expect(configured.headers.get("strict-transport-security")).toBe("max-age=31536000");
    const response = await proxy(new NextRequest(url, { headers: { [EMBED_HEADER]: "web" } }), event);
    expect(mocks.clerk).not.toHaveBeenCalled();
    expect(response!.headers.get(`x-middleware-request-${EMBED_HEADER}`)).toBe("embed");
    const csp = response!.headers.get("content-security-policy")!;
    expect(csp.split("; ").find(item => item.startsWith("frame-ancestors"))).toBe(`frame-ancestors ${EMBED_ANCESTORS.join(" ")}`);
    const nonce = response!.headers.get("x-middleware-request-x-nonce");
    expect(nonce).toBeTruthy(); expect(csp).toContain(`'nonce-${nonce}'`);
    expect(response!.headers.get("x-middleware-request-content-security-policy")).toBe(csp);
  });
  it.each([
    ["/", "web"], ["/rooms", "web"], ["/rooms/ABC123", "web"], ["/r/ABC123", "room"], ["/r/ABC123/projector", "room"],
    ["/embedded", "web"], ["/embedder/meet", "web"], ["/rooms/r/ABC123", "web"],
  ])("keeps %s denied and strips a forged embed marker", async (path, surface) => {
    const url = `https://askone.example${path}`;
    const configured = await unstable_getResponseFromNextConfig({ url, nextConfig });
    expect(configured.headers.get("x-frame-options")).toBe("DENY");
    const response = await proxy(new NextRequest(url, { headers: { [EMBED_HEADER]: "embed" } }), event);
    // Clerk's middleware runs on the audience's room too: it owns the CSP.
    expect(mocks.clerk).toHaveBeenCalledOnce();
    expect(response!.headers.get(`x-middleware-request-${EMBED_HEADER}`)).toBe(surface);
    expect(isPublicRoomPath(path)).toBe(surface === "room");
    expect(mocks.policy).toMatchObject({ contentSecurityPolicy: { strict: true, directives: { "frame-ancestors": ["'none'"] } } });
    expect(isEmbedPath(path)).toBe(false);
  });
  it("uses a fresh nonce and grants no vendor fetch/script/frame source", async () => {
    const a = await proxy(new NextRequest("https://askone.example/embed/meet"), event);
    const b = await proxy(new NextRequest("https://askone.example/embed/meet"), event);
    expect(a!.headers.get("content-security-policy")).not.toBe(b!.headers.get("content-security-policy"));
    const csp = embedCsp("test");
    expect(csp).toContain("connect-src 'self'; frame-src 'none'");
    expect(csp).not.toContain("unsafe-eval");
    expect(csp).not.toContain("gstatic");
    expect(csp).not.toContain("appssdk.zoom.us");
  });
  /* Google Identity Services on the signed-out Meet panel (2026-10-06): the
     four sources Google documents for a CSP, on the Meet surface only, and
     only while Meet sign-in is configured. Each directive is compared whole,
     so a broader source (the bare origin, a wildcard, gstatic) cannot slip in. */
  const directive = (csp: string, name: string) => csp.split("; ").find(item => item.startsWith(`${name} `));
  it("admits exactly Google's documented sign-in sources when asked, and nothing broader", () => {
    const csp = embedCsp("n0nce", false, true);
    expect(directive(csp, "script-src")).toBe("script-src 'self' 'nonce-n0nce' 'strict-dynamic' https://accounts.google.com/gsi/client");
    expect(directive(csp, "frame-src")).toBe("frame-src https://accounts.google.com/gsi/");
    expect(directive(csp, "connect-src")).toBe("connect-src 'self' https://accounts.google.com/gsi/");
    expect(directive(csp, "style-src")).toBe("style-src 'self' 'unsafe-inline' https://accounts.google.com/gsi/style");
    // No form leaves the site now that the pop-up sign-in is gone; everything else is unchanged.
    expect(directive(csp, "form-action")).toBe("form-action 'self'");
    for (const unchanged of ["default-src", "img-src", "font-src", "object-src", "base-uri", "frame-ancestors"]) {
      expect(directive(csp, unchanged), unchanged).toBe(directive(embedCsp("n0nce"), unchanged));
    }
    expect(csp).not.toMatch(/accounts\.google\.com(?!\/gsi\/)|\*\.google|gstatic|googleapis/);
    expect(Object.values(GOOGLE_IDENTITY).every(source => source.startsWith("https://accounts.google.com/gsi/"))).toBe(true);
  });
  it("keeps every Google source out of the policy unless the Meet sign-in asks", () => {
    const csp = embedCsp("n0nce");
    expect(csp).not.toContain("accounts.google.com");
    expect(directive(csp, "frame-src")).toBe("frame-src 'none'");
    expect(directive(csp, "form-action")).toBe("form-action 'self'");
  });
  it.each([
    ["/embed/meet", true], ["/embed/meet/stage", true], ["/embed/meet/sign-in", true],
    ["/embed/zoom", false], ["/embed/zoom/stage", false], ["/embed/r/ABC234/participate", false], ["/embed/visitor", false], ["/embed/meeting", false],
  ])("gives %s Google's sign-in sources only while configured: %s", async (path, meet) => {
    expect(isMeetSurfacePath(path)).toBe(meet);
    vi.stubEnv("GOOGLE_OAUTH_CLIENT_ID", "123-askone.apps.googleusercontent.com");
    const configured = (await proxy(new NextRequest(`https://askone.example${path}`), event))!.headers.get("content-security-policy")!;
    expect(configured.includes(GOOGLE_IDENTITY.script)).toBe(meet);
    expect(directive(configured, "frame-src")).toBe(meet ? `frame-src ${GOOGLE_IDENTITY.frame}` : "frame-src 'none'");
    vi.stubEnv("GOOGLE_OAUTH_CLIENT_ID", "");
    const unconfigured = (await proxy(new NextRequest(`https://askone.example${path}`), event))!.headers.get("content-security-policy")!;
    expect(unconfigured).not.toContain("accounts.google.com");
  });
  it.each(["/embed/r/ABC234/participate", "/embed/visitor", "/r/ABC234", "/rooms"])("strips a forged Zoom host marker on %s", async path => {
    const response = await proxy(new NextRequest(`https://askone.example${path}`, {
      headers: { [ZOOM_HOST_SURFACE_HEADER]: "zoom" },
    }), event);
    expect(response!.headers.get(`x-middleware-request-${ZOOM_HOST_SURFACE_HEADER}`)).toBeNull();
  });
  it.each(["/embed/meet", "/embed/meet/stage"])("marks %s as the Meet host surface, never Zoom, without granting a credential", async path => {
    const response = await proxy(new NextRequest(`https://askone.example${path}`, {
      headers: { [ZOOM_HOST_SURFACE_HEADER]: "zoom" },
    }), event);
    expect(response!.headers.get(`x-middleware-request-${ZOOM_HOST_SURFACE_HEADER}`)).toBe("meet");
    expect(response!.headers.get("set-cookie")).toBeNull();
  });
  it.each(["/embed/zoom", "/embed/zoom/stage"])("marks %s as the Zoom host surface without granting a credential", async path => {
    const response = await proxy(new NextRequest(`https://askone.example${path}`, {
      headers: { [ZOOM_HOST_SURFACE_HEADER]: "forged" },
    }), event);
    expect(response!.headers.get(`x-middleware-request-${ZOOM_HOST_SURFACE_HEADER}`)).toBe("zoom");
    expect(response!.headers.get("set-cookie")).toBeNull();
  });
});
