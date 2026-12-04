import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

/** Pure crypto; the configured pepper is imported only by the server adapter. */
export function apiTokenHash(workspaceId: string, secret: string, pepper: string): string {
  return createHmac("sha256", pepper).update(`${workspaceId}\0${secret}`).digest("hex");
}

export function newApiToken(workspaceId: string, pepper: string) {
  const kid = randomBytes(12).toString("base64url");
  const secret = randomBytes(32).toString("base64url");
  return { kid, hash: apiTokenHash(workspaceId, secret, pepper), plaintext: `ask_${kid}.${secret}` };
}

export function parseApiToken(value: string | null) {
  const match = /^Bearer ask_([A-Za-z0-9_-]{16})\.([A-Za-z0-9_-]{43})$/i.exec(value ?? "");
  return match ? { kid: match[1], secret: match[2] } : null;
}

export function matchesApiToken(workspaceId: string, secret: string, hash: string, pepper: string) {
  const expected = Buffer.from(apiTokenHash(workspaceId, secret, pepper), "hex");
  // Always compare fixed-length digests, including a malformed stored hash.
  const valid = /^[a-f0-9]{64}$/.test(hash);
  const stored = valid ? Buffer.from(hash, "hex") : Buffer.alloc(32);
  return timingSafeEqual(expected, stored) && valid;
}
