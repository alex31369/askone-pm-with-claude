import type { NextRequest } from "next/server";
import { hashZoomKeepTicket } from "@/lib/zoom-host-crypto";
import { ZOOM_KEEP_COOKIE } from "@/lib/zoom-keep-cookie";
import { handOffLinkCode } from "@/lib/zoom-link-cookie";
import { ZOOM_KEEP_TICKET_MAX_AGE } from "@/lib/zoom-policy";

/** The L1 keep link (`?t=`). New links use `/k/<code>`; this stays so links
 * issued before L2 keep working for the hour they are valid. It hands the
 * ticket off only: it never consumes it, authorizes a target, or moves rooms. */
export function GET(request: NextRequest) {
  const values = request.nextUrl.searchParams.getAll("t");
  const ticket = values.length === 1 && hashZoomKeepTicket(values[0]) ? values[0] : null;
  return handOffLinkCode(request, ticket, { name: ZOOM_KEEP_COOKIE, path: "/keep", maxAge: ZOOM_KEEP_TICKET_MAX_AGE, to: "/keep" });
}
