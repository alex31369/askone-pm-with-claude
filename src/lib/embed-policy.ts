/** Routing/presentation only. This header is overwritten by proxy on every
 * matched request; neither it nor a vendor message grants a permission. */
export const EMBED_HEADER = "x-askone-surface";
export const EMBED_ANCESTORS = ["https://meet.google.com", "https://zoom.us", "https://*.zoom.us"] as const;
export const isEmbedPath = (path: string) => path === "/embed" || path.startsWith("/embed/");

/** The audience's room and the wall: `/r/<code>` and everything under it. The
 *  header says `room` there, and the root layout mounts no `ClerkProvider`,
 *  because nobody signs in on a phone in the room and Clerk's browser bundle
 *  was ~460KB of script on every one of them (measured on production,
 *  `2026-09-25`). Clerk's middleware still runs: it owns this surface's CSP
 *  nonce, and a signed-in host who opens their own room keeps their session.
 *  No component on these routes reads Clerk — the embed surface already
 *  renders the same screens without it. A client-side navigation does not
 *  re-render the root layout, so a same-tab link from here to a page that
 *  needs Clerk would arrive without its provider: every such link opens a
 *  new tab, and `tests/unit/room-surface-links.test.ts` holds that. */
export const isPublicRoomPath = (path: string) => path === "/r" || path.startsWith("/r/");

/** Bundled SDK entry points use parent/native messaging in the documented API.
 * No meeting-SDK CDN, frame or vendor fetch is allowed. The one third party is
 * Google Identity Services on the signed-out Meet panel (One Tap and the Sign
 * in with Google button, 2026-10-06), admitted at exactly the paths Google
 * documents for a CSP — developers.google.com/identity/gsi/web/guides/
 * get-google-api-clientid#content_security_policy — and nothing broader:
 * the script, `/gsi/` frames (the button and the One Tap prompt), `/gsi/`
 * endpoints and `/gsi/style`. No form leaves the site any more (the pop-up
 * sign-in that needed `form-action` to reach Google was removed). The exact
 * pinned-package network audit is still a release prerequisite.
 */
export const GOOGLE_IDENTITY = {
  script: "https://accounts.google.com/gsi/client",
  frame: "https://accounts.google.com/gsi/",
  connect: "https://accounts.google.com/gsi/",
  style: "https://accounts.google.com/gsi/style",
} as const;

/** Only the Meet surface (`/embed/meet` and below, where a client-side
 *  navigation can reach the signed-out panel) gets Google's origins; Zoom,
 *  the shared participation routes and the cookie bootstrap keep none. */
export const isMeetSurfacePath = (path: string) => path === "/embed/meet" || path.startsWith("/embed/meet/");

export function embedCsp(nonce: string, development = false, googleSignIn = false): string {
  const google = (source: string) => googleSignIn ? ` ${source}` : "";
  return [
    "default-src 'self'",
    // `'strict-dynamic'` admits Google's script because our nonce-trusted
    // bundle inserts it; the URL is for engines without `'strict-dynamic'`.
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${google(GOOGLE_IDENTITY.script)}${development ? " 'unsafe-eval'" : ""}`,
    `style-src 'self' 'unsafe-inline'${google(GOOGLE_IDENTITY.style)}`, "img-src 'self' data: blob:",
    "font-src 'self'", `connect-src 'self'${google(GOOGLE_IDENTITY.connect)}${development ? " ws: wss:" : ""}`,
    `frame-src ${googleSignIn ? GOOGLE_IDENTITY.frame : "'none'"}`, "object-src 'none'", "base-uri 'self'", "form-action 'self'",
    `frame-ancestors ${EMBED_ANCESTORS.join(" ")}`,
    ...(!development ? ["upgrade-insecure-requests"] : []),
  ].join("; ");
}
