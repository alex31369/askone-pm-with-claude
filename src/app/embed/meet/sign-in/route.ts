import { cookies } from "next/headers";
import type { NextRequest } from "next/server";
import { z } from "zod";
import { env } from "@/lib/env";
import { googleIdTokens, GoogleKeysUnavailable, MAX_ID_TOKEN_LENGTH } from "@/lib/google-id-token";
import { meetHostEnabled, readMeetNonce } from "@/lib/google-sign-in";
import { assertSameOrigin } from "@/lib/request";
import { completeMeetSignIn, MeetSignInSpent, MeetSignInUnavailable } from "@/lib/zoom-host";
import { MEET_NONCE_COOKIE, meetNonceCookieOptions, type MeetSignInStatus } from "@/lib/zoom-policy";

/* Google Identity Services hands the Meet panel a `credential` — a Google ID
   token — from One Tap or the Sign in with Google button, and the panel posts
   it here. In order:

   1. Same origin. Google's documented CSRF token (`g_csrf_token`) exists only
      for its redirect mode, which cannot run inside Meet's iframe; in callback
      mode the panel's own fetch carries a real Origin, checked by
      `assertSameOrigin` like every other embed mutation.
   2. This browser's nonce cookie, signed and unexpired.
   3. The token: Google's signature, our client ID, Google's issuer, expiry,
      and the nonce from step 2 (`src/lib/google-id-token.ts`).
   4. `completeMeetSignIn` spends the nonce in the database — a second use of
      the same token, even with the same cookie, is refused — and sets the
      same `askone_meet_host` cookie the pop-up sign-in did, for the same
      `google:<sub>` hash, so returning hosts find their rooms.

   Every verification outcome except "Google could not be reached" clears the
   nonce: one attempt per nonce, and the panel asks for a new one. Only
   `sub` is used; the email, name and picture in the token are discarded. */

export const dynamic = "force-dynamic";

const bodySchema = z.object({ credential: z.string().min(1).max(MAX_ID_TOKEN_LENGTH) }).strict();

async function reply(httpStatus: number, status: MeetSignInStatus, clearNonce: boolean) {
  if (clearNonce) (await cookies()).set(MEET_NONCE_COOKIE, "", { ...meetNonceCookieOptions, maxAge: 0 });
  return Response.json({ status }, { status: httpStatus, headers: { "Cache-Control": "no-store" } });
}

export async function POST(request: NextRequest) {
  try { await assertSameOrigin(); }
  catch { return reply(403, "refused", false); }
  if (!meetHostEnabled()) return reply(404, "unavailable", false);
  // A credential is a few kilobytes; refuse anything far larger before reading it.
  if (Number(request.headers.get("content-length") ?? 0) > 4 * MAX_ID_TOKEN_LENGTH) return reply(400, "refused", false);
  const body = bodySchema.safeParse(await request.json().catch(() => null));
  if (!body.success) return reply(400, "refused", false);
  const nonce = readMeetNonce(request.cookies.get(MEET_NONCE_COOKIE)?.value);
  if (!nonce) return reply(401, "expired", true);
  let identity;
  try {
    identity = await googleIdTokens.verify(body.data.credential, { clientId: env().GOOGLE_OAUTH_CLIENT_ID, nonce: nonce.nonce });
  } catch (error) {
    // The nonce survives: the person can try again once Google answers.
    if (error instanceof GoogleKeysUnavailable) return reply(503, "retry", false);
    throw error;
  }
  if (!identity) return reply(401, "refused", true);
  try {
    // The spent row lives as long as either half of the pair could still be replayed.
    await completeMeetSignIn(identity.subject, nonce.nonce, Math.min(identity.expiresAt, nonce.expiresAt));
  } catch (error) {
    if (error instanceof MeetSignInSpent) return reply(409, "used", true);
    if (error instanceof MeetSignInUnavailable) return reply(404, "unavailable", true);
    throw error;
  }
  return reply(200, "signed-in", true);
}
