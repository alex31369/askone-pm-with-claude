import "server-only";
import { createPublicKey, timingSafeEqual, verify as verifySignature, type KeyObject } from "node:crypto";
import { z } from "zod";

/* Google Identity Services and Workspace HTTP add-ons use the same Google
   RS256 keys, issuer and lifetime checks. Meet additionally requires the
   browser's nonce; Workspace callbacks instead bind the system token to the
   exact endpoint and deployment service account, and the user token to the
   add-on's own OAuth client ID (the alternate-runtimes guide).

   These tokens arrive from callers, rather than our own token exchange with
   Google, so their signatures are the proof that Google issued them. Nothing here is
   decoded and trusted before that signature verifies. Only `sub` and `exp`
   leave this module: the email, name and picture Google puts in every such
   token are never returned, stored or logged. */

export const GOOGLE_CERTS_URL = "https://www.googleapis.com/oauth2/v3/certs";
const ISSUERS = new Set(["https://accounts.google.com", "accounts.google.com"]);
/** Google's tokens are about 1–1.5 KB; a picture URL can add a few hundred bytes. */
export const MAX_ID_TOKEN_LENGTH = 8192;
/** A `kid` missing from a still-fresh key set refreshes it at most this often
 *  (a failed refresh too), so strangers posting random `kid`s cannot turn every
 *  request into a fetch from Google — the L10 lesson (`src/lib/mcp-auth.ts`). */
export const GOOGLE_KEY_REFRESH_MS = 60_000;
/** With no usable key set every token fails, so a failed fetch is retried this
 *  soon instead: one network blip must not refuse every Meet sign-in and Slides
 *  call for a minute (found on the first real Slides install, `2026-11-03`).
 *  A few seconds still bounds the fetches strangers can cause. */
export const GOOGLE_KEY_RETRY_MS = 5_000;
/** Google's `Cache-Control: max-age` decides how long a key set is used,
 *  clamped so a missing or absurd header cannot pin keys for days. */
const MIN_KEY_AGE_MS = 60_000;
const MAX_KEY_AGE_MS = 24 * 60 * 60 * 1000;
/** Tolerance for `iat`/`nbf` a little ahead of our clock. `exp` gets none. */
const CLOCK_SKEW_S = 300;
/** `google:<sub>` must fit `hashZoomUser`'s 256 characters; Google's are ~21 digits. */
const MAX_SUBJECT = 200;

/** Google's keys could not be fetched: retryable, never "invalid token" — a
 *  new sign-in cannot repair an outage (L10 round 1). */
export class GoogleKeysUnavailable extends Error {}

export type GoogleKeySet = { keys: Map<string, KeyObject>; maxAgeMs: number };
export type GoogleKeyLoader = () => Promise<GoogleKeySet>;
export type GoogleIdentity = { subject: string; expiresAt: number };
export type GoogleIdTokenVerifier = {
  verify(token: string, expected: { clientId: string; nonce: string }): Promise<GoogleIdentity | null>;
  verifyAddOn(token: string, expected: { audience: string; serviceAccountEmail?: string }): Promise<GoogleIdentity | null>;
};

const base64url = /^[A-Za-z0-9_-]+$/;
const jwkSchema = z.object({ kty: z.literal("RSA"), kid: z.string().min(1).max(256), n: z.string().regex(base64url),
  e: z.string().regex(base64url), alg: z.string().optional(), use: z.string().optional() });
const headerSchema = z.object({ alg: z.literal("RS256"), kid: z.string().min(1).max(256), typ: z.string().optional() });
const claimsSchema = z.object({
  iss: z.string(), aud: z.union([z.string(), z.array(z.string()).min(1).max(10)]), azp: z.string().optional(),
  sub: z.string().min(1).max(MAX_SUBJECT), exp: z.number().int().positive(), iat: z.number().int().nonnegative(),
  nbf: z.number().int().optional(), nonce: z.string().min(1).max(256).optional(),
  // Checked only for a system token. Neither field leaves this module.
  email: z.unknown().optional(), email_verified: z.unknown().optional(),
});

/** RSA signing keys from a JWKS body; anything else in it is ignored. */
export function googleKeysFromJwks(body: unknown): Map<string, KeyObject> {
  const keys = new Map<string, KeyObject>();
  const list = z.object({ keys: z.array(z.unknown()).max(32) }).safeParse(body);
  for (const entry of list.success ? list.data.keys : []) {
    const jwk = jwkSchema.safeParse(entry);
    if (!jwk.success || (jwk.data.alg && jwk.data.alg !== "RS256") || (jwk.data.use && jwk.data.use !== "sig")) continue;
    try { keys.set(jwk.data.kid, createPublicKey({ key: { kty: "RSA", n: jwk.data.n, e: jwk.data.e }, format: "jwk" })); }
    catch { /* not a usable RSA key */ }
  }
  if (!keys.size) throw new GoogleKeysUnavailable("google_keys_empty");
  return keys;
}

export function keySetAge(cacheControl: string | null): number {
  const match = /(?:^|[,\s])max-age=(\d{1,9})(?:$|[,\s])/i.exec(cacheControl ?? "");
  const age = match ? Number(match[1]) * 1000 : MIN_KEY_AGE_MS;
  return Math.min(MAX_KEY_AGE_MS, Math.max(MIN_KEY_AGE_MS, age));
}

/** Google's published keys. Every failure is `GoogleKeysUnavailable`. */
export async function fetchGoogleKeys(fetcher: typeof fetch = fetch): Promise<GoogleKeySet> {
  let response: Response;
  try {
    response = await fetcher(GOOGLE_CERTS_URL, { cache: "no-store", signal: AbortSignal.timeout(5_000) });
  } catch (error) {
    throw new GoogleKeysUnavailable(error instanceof Error && error.name === "TimeoutError" ? "google_keys_timeout" : "google_keys_unreachable");
  }
  if (!response.ok) throw new GoogleKeysUnavailable(`google_keys_${response.status}`);
  const body: unknown = await response.json().catch(() => null);
  return { keys: googleKeysFromJwks(body), maxAgeMs: keySetAge(response.headers.get("cache-control")) };
}

function json(segment: string): unknown {
  try { return JSON.parse(Buffer.from(segment, "base64url").toString("utf8")); } catch { return null; }
}

function sameText(a: string, b: string): boolean {
  const left = Buffer.from(a), right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

export function createGoogleIdTokenVerifier(load: GoogleKeyLoader = fetchGoogleKeys, now: () => number = Date.now): GoogleIdTokenVerifier {
  let cache: { keys: Map<string, KeyObject>; until: number; at: number } | null = null;
  let failedAt: number | null = null;
  let loading: Promise<Map<string, KeyObject>> | null = null;

  function refresh(): Promise<Map<string, KeyObject>> {
    loading ??= load().then(set => {
      cache = { keys: set.keys, until: now() + set.maxAgeMs, at: now() };
      failedAt = null;
      return set.keys;
    }, error => {
      failedAt = now();
      throw error instanceof GoogleKeysUnavailable ? error : new GoogleKeysUnavailable("google_keys_unreachable");
    }).finally(() => { loading = null; });
    return loading;
  }

  /** The key named by `kid`, or null when Google has no such key. The `kid` is
   *  read from the unverified header only to choose a key; it confers nothing. */
  async function keyFor(kid: string): Promise<KeyObject | null> {
    const time = now();
    const fresh = cache && cache.until > time ? cache : null;
    const known = fresh?.keys.get(kid);
    if (known) return known;
    const last = Math.max(cache?.at ?? -Infinity, failedAt ?? -Infinity);
    if (time - last < (fresh ? GOOGLE_KEY_REFRESH_MS : GOOGLE_KEY_RETRY_MS)) {
      if (failedAt !== null && failedAt === last) throw new GoogleKeysUnavailable("google_keys_recent_failure");
      if (fresh) return null;
    }
    return (await refresh()).get(kid) ?? null;
  }

  async function verifiedClaims(token: string): Promise<z.infer<typeof claimsSchema> | null> {
    if (typeof token !== "string" || token.length > MAX_ID_TOKEN_LENGTH) return null;
    const parts = token.split(".");
    if (parts.length !== 3 || !parts.every(part => base64url.test(part))) return null;
    // `alg` is pinned before any key is chosen: `none`, HS256 with a public
    // key as the secret, and every other substitution end here.
    const header = headerSchema.safeParse(json(parts[0]));
    if (!header.success) return null;
    const key = await keyFor(header.data.kid);
    if (!key) return null;
    const signed = verifySignature("sha256", Buffer.from(`${parts[0]}.${parts[1]}`), key, Buffer.from(parts[2], "base64url"));
    if (!signed) return null;
    // Only now is the payload read.
    const parsed = claimsSchema.safeParse(json(parts[1]));
    if (!parsed.success) return null;
    const claims = parsed.data;
    const seconds = now() / 1000;
    if (!ISSUERS.has(claims.iss)) return null;
    if (claims.exp <= seconds || claims.iat > seconds + CLOCK_SKEW_S || (claims.nbf !== undefined && claims.nbf > seconds + CLOCK_SKEW_S)) return null;
    return claims;
  }

  const identity = (claims: z.infer<typeof claimsSchema>): GoogleIdentity => ({ subject: claims.sub, expiresAt: claims.exp * 1000 });

  return { async verify(token, expected) {
    if (!expected.clientId || !expected.nonce) return null;
    const claims = await verifiedClaims(token);
    if (!claims) return null;
    const audiences = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
    if (!audiences.includes(expected.clientId)) return null;
    // More than one audience: OpenID Connect Core § 3.1.3.7 wants `azp` to be us.
    if (audiences.length > 1 && claims.azp !== expected.clientId) return null;
    // The nonce this browser holds in its cookie: a token minted for another
    // browser, another sign-in, or with no nonce at all is refused.
    if (!claims.nonce || !sameText(claims.nonce, expected.nonce)) return null;
    return identity(claims);
  }, async verifyAddOn(token, expected) {
    if (!expected.audience || expected.serviceAccountEmail === "") return null;
    const claims = await verifiedClaims(token);
    if (!claims || claims.aud !== expected.audience) return null;
    if (expected.serviceAccountEmail !== undefined &&
      (claims.email !== expected.serviceAccountEmail || claims.email_verified !== true)) return null;
    return identity(claims);
  } };
}

/** One per server instance, so Google's keys are fetched once per cache lifetime. */
export const googleIdTokens = createGoogleIdTokenVerifier();
