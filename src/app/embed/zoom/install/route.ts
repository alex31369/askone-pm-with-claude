import { NextResponse, type NextRequest } from "next/server";

// A tokenless installation landing, not a login or account-linking endpoint.
// Never interpret an OAuth code as a public room code, reflect it, or store it.
export function GET(request: NextRequest) {
  const response = NextResponse.redirect(new URL("/embed/zoom", request.url), 303);
  response.headers.set("Cache-Control", "private, no-store");
  response.headers.set("Referrer-Policy", "no-referrer");
  return response;
}
