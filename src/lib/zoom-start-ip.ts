import "server-only";
import { isIP } from "node:net";

export type ClientIpHeader = "x-nf-client-connection-ip" | "cf-connecting-ip";

/** Netlify supplies `x-nf-client-connection-ip`, the default. Every other
 * header is caller-controlled on Netlify (Cloudflare is DNS only), so the
 * alternative is opt-in: `cf-connecting-ip` is set by Cloudflare's edge and is
 * trustworthy only when the origin is reachable solely through a Cloudflare
 * tunnel — the local server shared over `cloudflared` for testing on a phone
 * (2026-10-01, L1). Loopback is solely a local harness default; deployed starts
 * fail closed if no usable address arrives. Never log this value. */
export function zoomStartIp(headers: Headers, appUrl: string,
  trusted: ClientIpHeader = "x-nf-client-connection-ip"): string | null {
  const supplied = headers.get(trusted)?.trim();
  if (supplied && isIP(supplied)) {
    if (isIP(supplied) === 4) return supplied;
    const canonical = new URL(`http://[${supplied}]/`).hostname.slice(1, -1);
    const mapped = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(canonical);
    if (mapped) {
      const a = parseInt(mapped[1], 16), b = parseInt(mapped[2], 16);
      return `${a >> 8}.${a & 255}.${b >> 8}.${b & 255}`;
    }
    return canonical;
  }
  const hostname = new URL(appUrl).hostname;
  return ["localhost", "127.0.0.1", "[::1]"].includes(hostname) ? "127.0.0.1" : null;
}
