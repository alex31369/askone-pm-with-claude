import "server-only";
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { env } from "./env";
import { MEET_NONCE_MAX_AGE } from "./zoom-policy";

/* The Google Meet host's sign-in. Meet's add-on SDK names no user, so a host
   signs in with Google (owner, 2026-10-02). Since 2026-10-06 that is Google
   Identity Services — the One Tap prompt with the official Sign in with Google
   button as its fallback — because Google's Marketplace review requires
   exactly those for a Meet add-on, and rejected the listing that used our own
   button and pop-up.

   The pop-up's authorization-code flow was removed rather than kept as a
   fallback. The Sign in with Google button *is* the fallback Google asks for;
   when Google's script cannot load, Google's sign-in pages are unreachable
   too, so a second path would add no availability. What it would add is
   surface: a client secret on our server, a code exchange, a pop-up handshake
   route and cookie, and a polled table of pending sign-ins. GIS needs none of
   them — only the public client ID.

   What replaces the pop-up's `state` is a nonce bound to this browser: minted
   by `/embed/meet/sign-in/nonce` into an HttpOnly, partitioned cookie, handed
   to Google, copied by Google into the signed ID token, compared on
   `/embed/meet/sign-in`, and spent once in the database (`completeMeetSignIn`).
   Only the token's `sub` is used, hashed as `google:<sub>` exactly as before,
   so a host who signed in through the pop-up finds the same rooms. */

/** The OAuth web client's ID — public by design: Google's script and button
 *  carry it in the page. Empty keeps the Meet panel's room-code picker. */
export function meetSignInClientId(): string | null {
  return env().GOOGLE_OAUTH_CLIENT_ID || null;
}

export function meetHostEnabled(): boolean {
  return !!meetSignInClientId();
}

const nonceText = /^[A-Za-z0-9_-]{43}$/;
const nonceSchema = z.object({ v: z.literal(1), nonce: z.string().regex(nonceText), exp: z.number().int().positive() }).strict();
export type MeetNonce = { nonce: string; expiresAt: number };

function nonceKey(): Buffer {
  return createHmac("sha256", env().PARTICIPANT_COOKIE_SECRET).update("askone/meet/sign-in-nonce/v1").digest();
}

/** A fresh nonce and the signed cookie that holds it. 32 random bytes. */
export function newMeetNonce(now = Date.now()): MeetNonce & { cookie: string } {
  const value = { v: 1 as const, nonce: randomBytes(32).toString("base64url"), exp: now + MEET_NONCE_MAX_AGE * 1000 };
  const body = Buffer.from(JSON.stringify(value)).toString("base64url");
  const signature = createHmac("sha256", nonceKey()).update(body).digest("base64url");
  return { nonce: value.nonce, expiresAt: value.exp, cookie: `${body}.${signature}` };
}

/** The nonce this browser holds, if its cookie is ours, intact and unexpired. */
export function readMeetNonce(cookie: string | undefined, now = Date.now()): MeetNonce | null {
  if (!cookie || cookie.length > 512) return null;
  const match = /^([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]{43})$/.exec(cookie);
  if (!match) return null;
  const expected = createHmac("sha256", nonceKey()).update(match[1]).digest();
  const given = Buffer.from(match[2], "base64url");
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  try {
    const parsed = nonceSchema.safeParse(JSON.parse(Buffer.from(match[1], "base64url").toString("utf8")));
    return parsed.success && parsed.data.exp > now ? { nonce: parsed.data.nonce, expiresAt: parsed.data.exp } : null;
  } catch { return null; }
}
