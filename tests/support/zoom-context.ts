import { createCipheriv, createHash, randomBytes } from "node:crypto";

/** Only the cryptographic Zoom envelope is real. This fixture supplies no SDK,
 * account, vendor request, capability or OAuth scope. Public/auth e2e can reuse
 * it as an extraHTTPHeaders Home request without contacting Zoom. */
export const TEST_ZOOM_CLIENT_SECRET = "test_zoom_context_secret_for_harness_only";
export function encryptZoomContext(payload: unknown, secret = TEST_ZOOM_CLIENT_SECRET,
  options: { ivLength?: number; aad?: Buffer; json?: string } = {}): string {
  const iv = randomBytes(options.ivLength ?? 12);
  const aad = options.aad ?? Buffer.from("zoom-context-fixture");
  const cipher = createCipheriv("aes-256-gcm", createHash("sha256").update(secret).digest(), iv);
  cipher.setAAD(aad);
  const ciphertext = Buffer.concat([cipher.update(options.json ?? JSON.stringify(payload), "utf8"), cipher.final()]);
  const aadLength = Buffer.alloc(2); aadLength.writeUInt16LE(aad.length);
  const cipherLength = Buffer.alloc(4); cipherLength.writeUInt32LE(ciphertext.length);
  return Buffer.concat([Buffer.from([iv.length]), iv, aadLength, aad, cipherLength, ciphertext, cipher.getAuthTag()]).toString("base64url");
}
