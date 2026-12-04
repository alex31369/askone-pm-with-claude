import { clerkMiddleware } from "@clerk/nextjs/server";
import { NextResponse, type NextRequest, type NextFetchEvent } from "next/server";
import { EMBED_HEADER, embedCsp, isEmbedPath, isMeetSurfacePath, isPublicRoomPath } from "@/lib/embed-policy";
import { refreshMeetHostCookie, refreshZoomHostCookie, setMeetHostCookie, setZoomHostCookie } from "@/lib/zoom-host-cookie";
import { ZOOM_HOST_SURFACE_HEADER } from "@/lib/zoom-policy";

/* Next 16 calls this file `proxy.ts`, not `middleware.ts`.
 *
 * Ordinary routes attach Clerk's verified session and strict CSP. `/embed`
 * supplies its own nonce CSP and bypasses Clerk entirely, and API transports
 * are excluded from the matcher so their bearer credentials never enter Clerk.
 * Neither grants access — every API handler authenticates its token and every
 * embed handler resolves and authorizes its data — and neither is a member
 * authorization path list: Clerk v7 deprecated
 * `createRouteMatcher` for exactly the reason the authorization model gives — path
 * matching can diverge from how Next routes a request, and a protected
 * resource then sits behind a pattern that no longer covers it.
 *
 * So every protected thing checks for itself, where the data is:
 * `/rooms` resolves the caller's workspace and redirects when there is none,
 * and every mutation goes through `requireWorkspaceAccess` or `requireVisitor`.
 * (`2026-08-27`, building `004`.) */

const memberProxy = clerkMiddleware((_auth, request) => {
  const headers = new Headers(request.headers);
  headers.delete(ZOOM_HOST_SURFACE_HEADER);
  // `room` is the audience's surface: same CSP and cookies as `web`, but the
  // root layout loads no Clerk UI there (`isPublicRoomPath`).
  headers.set(EMBED_HEADER, isPublicRoomPath(request.nextUrl.pathname) ? "room" : "web");
  return NextResponse.next({ request: { headers } });
}, {
  contentSecurityPolicy: {
    strict: true,
    directives: {
      "frame-ancestors": ["'none'"], "object-src": ["'none'"], "base-uri": ["'self'"],
      "connect-src": ["https://*.clarity.ms"],
      "img-src": ["data:", "https://*.clarity.ms", "https://c.bing.com"],
    },
  },
});

export default function proxy(request: NextRequest, event: NextFetchEvent) {
  if (!isEmbedPath(request.nextUrl.pathname)) return memberProxy(request, event);
  // No Clerk verification, session refresh, scripts or development handshake
  // inside an iframe. Public handlers still resolve and authorize their data.
  const nonce = Buffer.from(crypto.randomUUID()).toString("base64");
  // Google's sign-in origins only where the signed-out Meet panel can render,
  // and only while Meet sign-in is configured (`embedCsp`).
  const googleSignIn = isMeetSurfacePath(request.nextUrl.pathname) && !!process.env.GOOGLE_OAUTH_CLIENT_ID?.trim();
  const policy = embedCsp(nonce, process.env.NODE_ENV === "development", googleSignIn);
  const headers = new Headers(request.headers);
  headers.delete(ZOOM_HOST_SURFACE_HEADER);
  for (const vendor of ["zoom", "meet"] as const) {
    if (request.nextUrl.pathname === `/embed/${vendor}` || request.nextUrl.pathname.startsWith(`/embed/${vendor}/`)) {
      headers.set(ZOOM_HOST_SURFACE_HEADER, vendor);
    }
  }
  headers.set(EMBED_HEADER, "embed");
  headers.set("x-nonce", nonce);
  headers.set("Content-Security-Policy", policy);
  const zoomCookie = refreshZoomHostCookie(request, headers);
  const meetCookie = refreshMeetHostCookie(request);
  const response = NextResponse.next({ request: { headers } });
  response.headers.set("Content-Security-Policy", policy);
  response.headers.set("Cache-Control", "private, no-store");
  setZoomHostCookie(response, zoomCookie);
  setMeetHostCookie(response, meetCookie);
  return response;
}

export const config = {
  matcher: [
    "/embed/:path*",
    // An invoice's id is opaque and may hold a dot and an extension, which the
    // static-file exclusion below would otherwise take out of Clerk.
    "/invoices/:path*",
    "/((?!api(?:/|$)|\\.well-known(?:/|$)|_next|[^?]*\\.(?:html?|css|js(?!on)|jpe?g|webp|png|gif|svg|ttf|woff2?|ico|csv|docx?|xlsx?|zip|webmanifest)).*)",
    "/trpc(.*)",
  ],
};
