import type { NextRequest } from "next/server";
import { hashZoomKeepTicket } from "@/lib/zoom-host-crypto";
import { ZOOM_KEEP_COOKIE } from "@/lib/zoom-keep-cookie";
import { handOffLinkCode } from "@/lib/zoom-link-cookie";
import { ZOOM_KEEP_TICKET_MAX_AGE } from "@/lib/zoom-policy";

/** The keep link a Zoom host copies out of the panel. Hands the ticket to
 * `/keep` in a cookie; signing in and confirming there is what moves rooms. */
export async function GET(request: NextRequest, { params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  return handOffLinkCode(request, hashZoomKeepTicket(code) ? code : null,
    { name: ZOOM_KEEP_COOKIE, path: "/keep", maxAge: ZOOM_KEEP_TICKET_MAX_AGE, to: "/keep" });
}
