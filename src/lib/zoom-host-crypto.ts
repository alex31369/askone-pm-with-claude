import "server-only";
import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { MEET_HOST_COOKIE_MAX_AGE, ZOOM_HOST_COOKIE_MAX_AGE, type HostVendor } from "./zoom-policy";

const hashSchema = z.string().regex(/^[0-9a-f]{64}$/);
const hostSchema = z.object({
  v: z.literal(1), userHash: hashSchema,
  issuedAt: z.number().int().nonnegative(), expiresAt: z.number().int().positive(),
}).strict();
export type ZoomHostCredential = z.infer<typeof hostSchema>;

function keyFor(secret: string, purpose: string): Buffer {
  return createHmac("sha256", secret).update(`askone/zoom/${purpose}/v1`).digest();
}

/** API_TOKEN_PEPPER supplies identity/rate keys. The stable hash exists only
 * in the anonymous workspace and the signed host cookie, never a Clerk row. */
export function hashZoomUser(uid: string, pepper: string): string {
  if (!uid || uid.length > 256 || !pepper) throw new Error("invalid_zoom_identity");
  return createHmac("sha256", keyFor(pepper, "identity")).update(uid).digest("hex");
}

/** Daily rotation prevents a retained IP counter identifying yesterday's IP,
 * and lets a user quota survive keeping rooms without retaining their stable
 * Zoom hash outside the workspace. */
export function hashZoomStartActor(actor: string, day: string, kind: "user" | "ip", pepper: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !actor || !pepper) throw new Error("invalid_zoom_counter");
  const dailyKey = createHmac("sha256", keyFor(pepper, `starts-${kind}`)).update(day).digest();
  return createHmac("sha256", dailyKey).update(actor).digest("hex");
}

/** Each vendor's host cookie has its own signing key and lifetime: 6 hours for
 *  Zoom, re-signed whenever a Home load carries Zoom's context, and 30 days for
 *  Meet, whose host signed in with Google once (owner, 2026-10-02). Zoom sends
 *  that context on the app's first load from the client, not on every load, so
 *  a panel open past 6 hours loses its host (2026-10-07). */
const COOKIE_KINDS: Record<HostVendor, { purpose: string; maxAge: number }> = {
  zoom: { purpose: "host-cookie", maxAge: ZOOM_HOST_COOKIE_MAX_AGE },
  meet: { purpose: "meet-host-cookie", maxAge: MEET_HOST_COOKIE_MAX_AGE },
};

export function signZoomHostCookie(userHash: string, cookieSecret: string, now = Date.now(), vendor: HostVendor = "zoom"): string {
  hashSchema.parse(userHash);
  if (!cookieSecret) throw new Error("invalid_cookie_key");
  const kind = COOKIE_KINDS[vendor];
  const body = Buffer.from(JSON.stringify({ v: 1, userHash, issuedAt: now,
    expiresAt: now + kind.maxAge * 1000 })).toString("base64url");
  const signature = createHmac("sha256", keyFor(cookieSecret, kind.purpose)).update(body).digest("base64url");
  return `${body}.${signature}`;
}

export function readZoomHostCookie(value: string | undefined, cookieSecret: string, now = Date.now(), vendor: HostVendor = "zoom"): ZoomHostCredential | null {
  if (!value || value.length > 512 || !cookieSecret) return null;
  const kind = COOKIE_KINDS[vendor];
  const match = /^([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]{43})$/.exec(value);
  if (!match) return null;
  const expected = createHmac("sha256", keyFor(cookieSecret, kind.purpose)).update(match[1]).digest();
  const given = Buffer.from(match[2], "base64url");
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  try {
    const bytes = Buffer.from(match[1], "base64url");
    if (bytes.toString("base64url") !== match[1]) return null;
    const parsed = hostSchema.safeParse(JSON.parse(bytes.toString("utf8")));
    if (!parsed.success) return null;
    const credential = parsed.data;
    if (credential.expiresAt <= now || credential.issuedAt > now + 30_000 || credential.expiresAt <= credential.issuedAt ||
      credential.expiresAt - credential.issuedAt > kind.maxAge * 1000) return null;
    return credential;
  } catch { return null; }
}

export function mintZoomKeepTicket(): string {
  return randomBytes(32).toString("base64url");
}

export function hashZoomKeepTicket(ticket: string): string | null {
  return hashTicket(ticket, "keep-ticket");
}

/** The one-time link that opens the host panel on another screen. A separate
 *  label, so a keep code can never be redeemed as a host code or vice versa. */
export function hashZoomHandoffTicket(ticket: string): string | null {
  return hashTicket(ticket, "host-handoff");
}

/** A spent Meet sign-in nonce: the token carried it, the database keeps only
 *  this hash, so the same token cannot sign anyone in twice. */
export function hashMeetSignIn(secret: string): string | null {
  return hashTicket(secret, "meet-sign-in");
}

function hashTicket(ticket: string, purpose: "keep-ticket" | "host-handoff" | "meet-sign-in"): string | null {
  if (!/^[A-Za-z0-9_-]{43}$/.test(ticket)) return null;
  const bytes = Buffer.from(ticket, "base64url");
  if (bytes.toString("base64url") !== ticket) return null;
  return createHash("sha256").update(`askone/zoom/${purpose}/v1\0`).update(bytes).digest("hex");
}
