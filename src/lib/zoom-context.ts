import "server-only";
import { createDecipheriv, createHash } from "node:crypto";
import { z } from "zod";

export const MAX_ZOOM_CONTEXT_BYTES = 4096;
const MAX_HEADER_LENGTH = Math.ceil(MAX_ZOOM_CONTEXT_BYTES * 4 / 3) + 2;
const contextSchema = z.object({
  uid: z.string().min(1).max(256).optional(),
  typ: z.string().regex(/^[a-z][a-z0-9_-]{0,31}$/),
  ts: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
  exp: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
});

export type ZoomContext = z.infer<typeof contextSchema>;

/** Authenticate before reading identity. Nothing from the header or decrypted
 * JSON is logged, persisted, or returned except this small allowlist. Zoom's
 * timestamps are milliseconds. Missing uid is a valid Guest Mode context. */
export function decryptZoomContext(
  value: string | null | undefined, clientSecret: string, now = Date.now(),
): ZoomContext | null {
  if (!clientSecret || !value || value.length > MAX_HEADER_LENGTH || !/^[A-Za-z0-9_-]+={0,2}$/.test(value)) return null;
  try {
    const packed = Buffer.from(value, "base64url");
    if (packed.length > MAX_ZOOM_CONTEXT_BYTES || packed.toString("base64url") !== value.replace(/=+$/, "")) return null;
    let offset = 0;
    function take(length: number) {
      if (length < 0 || offset + length > packed.length) throw new Error("invalid_context");
      const part = packed.subarray(offset, offset + length);
      offset += length;
      return part;
    }
    const ivLength = take(1).readUInt8();
    if (ivLength < 12 || ivLength > 16) return null;
    const iv = take(ivLength);
    const aadLength = take(2).readUInt16LE();
    if (aadLength > 1024) return null;
    const aad = take(aadLength);
    const cipherLength = take(4).readUInt32LE();
    if (cipherLength < 1 || cipherLength > 3072) return null;
    const ciphertext = take(cipherLength);
    const tag = take(16);
    if (offset !== packed.length) return null;
    const decipher = createDecipheriv("aes-256-gcm", createHash("sha256").update(clientSecret).digest(), iv);
    decipher.setAAD(aad);
    decipher.setAuthTag(tag);
    const json = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString("utf8");
    const parsed = contextSchema.safeParse(JSON.parse(json));
    if (!parsed.success || parsed.data.exp <= now || parsed.data.exp <= parsed.data.ts || parsed.data.ts > now + 30_000) return null;
    return parsed.data;
  } catch {
    return null;
  }
}
