"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { hashZoomHandoffTicket } from "@/lib/zoom-host-crypto";
import { ZOOM_HANDOFF_COOKIE } from "@/lib/zoom-policy";
import { redeemZoomHostHandoff } from "@/lib/zoom-host";

/** Spend the host-controls code and open the host panel in this browser.
 * The cookie is cleared whatever happens, so a failed code shows the
 * "expired" state on the next render rather than offering the button again. */
export async function openZoomHostControls(): Promise<void> {
  const jar = await cookies();
  const code = jar.get(ZOOM_HANDOFF_COOKIE)?.value;
  jar.set(ZOOM_HANDOFF_COOKIE, "", { path: "/h", maxAge: 0 });
  const redeemed = code && hashZoomHandoffTicket(code) ? await redeemZoomHostHandoff(code) : null;
  if (!redeemed) redirect("/h");
  redirect(redeemed.openRoomCode ? `/embed/zoom?code=${redeemed.openRoomCode}` : "/embed/zoom");
}
