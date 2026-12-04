import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";

/* The anonymous token: random, unguessable, one row per
   token, the hash stored and never the plaintext. It proves "same visitor as
   before" and nothing more — a member route never reads it, and it never
   carries a claim.

   We sign it as well (the section leaves that call to the agent): a cookie
   whose HMAC does not check is rejected before it can cost a database hit.

   Pure and dependency-free, so the unit suite holds it. */

export const VISITOR_COOKIE = "askone_visitor";

/** 30 days: long enough that a refresh, or a second session in the same talk,
 *  is the same participant; short enough that it does not linger. */
export const VISITOR_COOKIE_MAX_AGE = 60 * 60 * 24 * 30;

export function mintVisitorSecret(): string {
  return randomBytes(32).toString("base64url");
}

export function signVisitorToken(secret: string, key: string): string {
  return `${secret}.${mac(secret, key)}`;
}

/** The secret carried by a cookie, or `null` if it was absent, malformed or
 *  forged. Constant-time comparison. */
export function readVisitorToken(value: string | undefined, key: string): string | null {
  if (!value) return null;
  const cut = value.lastIndexOf(".");
  if (cut <= 0 || cut === value.length - 1) return null;

  const secret = value.slice(0, cut);
  const given = Buffer.from(value.slice(cut + 1));
  const expected = Buffer.from(mac(secret, key));
  if (given.length !== expected.length) return null;
  if (!timingSafeEqual(given, expected)) return null;

  return secret;
}

/** What the database stores: the hash, never the token. */
export function hashVisitorSecret(secret: string): string {
  return createHash("sha256").update(secret).digest("hex");
}

function mac(secret: string, key: string): string {
  return createHmac("sha256", key).update(secret).digest("base64url");
}
