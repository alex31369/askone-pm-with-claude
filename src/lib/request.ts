import "server-only";
import { headers } from "next/headers";
import { isSameOrigin } from "./origin";

/* Reading the request, in one place. */

export class CrossOrigin extends Error {}

/** The origin check on every mutation: `Sec-Fetch-Site` decides
 *  when the browser sends it, and Origin against Host only when it does not
 *  (`origin.ts`). */
export async function assertSameOrigin(): Promise<void> {
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host");
  if (!isSameOrigin(h.get("origin"), host, h.get("sec-fetch-site"))) throw new CrossOrigin("Origin does not match host");
}

/** The absolute base URL this request arrived on, so a join link is the link a
 *  person can actually type. */
export async function requestOrigin(): Promise<string> {
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "localhost:3000";
  const proto = h.get("x-forwarded-proto") ?? (host.startsWith("localhost") ? "http" : "https");
  return `${proto}://${host}`;
}
