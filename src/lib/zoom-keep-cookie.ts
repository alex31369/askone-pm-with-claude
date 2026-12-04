import "server-only";
import { cookies } from "next/headers";
import { hashZoomKeepTicket } from "./zoom-host-crypto";
import { ZOOM_KEEP_TICKET_MAX_AGE } from "./zoom-policy";

export const ZOOM_KEEP_COOKIE = "askone_zoom_keep";
export function zoomKeepCookieOptions(secure: boolean) {
  return { httpOnly: true, sameSite: "lax" as const, secure, path: "/keep", maxAge: ZOOM_KEEP_TICKET_MAX_AGE };
}
export async function readZoomKeepTicket(): Promise<string | null> {
  const ticket = (await cookies()).get(ZOOM_KEEP_COOKIE)?.value;
  return ticket && hashZoomKeepTicket(ticket) ? ticket : null;
}
