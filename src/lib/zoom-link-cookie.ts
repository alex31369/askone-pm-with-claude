import "server-only";
import { NextResponse, type NextRequest } from "next/server";

/* Both links that leave the Zoom panel — keep (`/k/<code>`) and host
   controls (`/h/<code>`) — arrive the same way: the code is in the path,
   because Zoom's `openUrl` is reported to drop query strings, and the first
   response moves it into a short-lived HttpOnly cookie and redirects to a
   clean address. So the code leaves the address bar, the history entry and
   any referrer before a page renders. This GET never spends the code: link
   scanners and browser prefetch issue GETs too, and a single-use code they
   consumed would be gone before the person clicked. */
export function handOffLinkCode(request: NextRequest, code: string | null, cookie: {
  name: string; path: string; maxAge: number; to: string;
}): NextResponse {
  const response = NextResponse.redirect(new URL(cookie.to, request.url), 303);
  response.headers.set("Cache-Control", "private, no-store");
  response.headers.set("Referrer-Policy", "no-referrer");
  // Lax so Clerk's top-level redirects return it to /keep. Localhost is the
  // HTTP browser harness; deployed URLs require Secure.
  response.cookies.set(cookie.name, code ?? "", {
    httpOnly: true, sameSite: "lax", secure: request.nextUrl.protocol === "https:", path: cookie.path,
    maxAge: code ? cookie.maxAge : 0,
  });
  return response;
}
