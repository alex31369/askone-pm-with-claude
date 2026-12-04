import { cookies } from "next/headers";
import { meetHostEnabled, newMeetNonce } from "@/lib/google-sign-in";
import { assertSameOrigin } from "@/lib/request";
import { hostSurface } from "@/lib/zoom-host";
import { MEET_NONCE_COOKIE, meetNonceCookieOptions } from "@/lib/zoom-policy";

/* The signed-out Meet panel asks for a nonce before it starts Google's One Tap
   prompt and button. The nonce goes to Google, which copies it into the ID
   token; this browser keeps it in an HttpOnly, partitioned cookie that only
   `/embed/meet/sign-in` reads, so a token is accepted only from the browser it
   was minted for. Nothing is stored server-side until a sign-in is spent.
   A route, not a Server Action: an action that sets a cookie re-renders the
   page, and this one runs on every signed-out panel load. */

export const dynamic = "force-dynamic";

const noStore = { "Cache-Control": "no-store" };

export async function POST() {
  try { await assertSameOrigin(); }
  catch { return Response.json({ status: "refused" }, { status: 403, headers: noStore }); }
  if (!meetHostEnabled() || (await hostSurface()) !== "meet") return Response.json({ status: "unavailable" }, { status: 404, headers: noStore });
  const { nonce, cookie, expiresAt } = newMeetNonce();
  (await cookies()).set(MEET_NONCE_COOKIE, cookie, meetNonceCookieOptions);
  return Response.json({ nonce, expiresIn: Math.floor((expiresAt - Date.now()) / 1000) }, { headers: noStore });
}
