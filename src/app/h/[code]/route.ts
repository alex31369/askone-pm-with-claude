import type { NextRequest } from "next/server";
import { hashZoomHandoffTicket } from "@/lib/zoom-host-crypto";
import { handOffLinkCode } from "@/lib/zoom-link-cookie";
import { ZOOM_HANDOFF_COOKIE, ZOOM_HANDOFF_MAX_AGE } from "@/lib/zoom-policy";

/** The host-controls link a Zoom host copies out of the panel. Hands the code
 * to `/h` in a cookie; the code is spent only when the person confirms there. */
export async function GET(request: NextRequest, { params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  return handOffLinkCode(request, hashZoomHandoffTicket(code) ? code : null,
    { name: ZOOM_HANDOFF_COOKIE, path: "/h", maxAge: ZOOM_HANDOFF_MAX_AGE, to: "/h" });
}
