import "server-only";
import type { NextRequest, NextResponse } from "next/server";
import { decryptZoomContext } from "./zoom-context";
import { hashZoomUser, readZoomHostCookie, signZoomHostCookie } from "./zoom-host-crypto";
import { MEET_HOST_COOKIE, meetHostCookieOptions, ZOOM_HOST_COOKIE, ZOOM_TEST_HOST_UID, zoomHostCookieOptions } from "./zoom-policy";

/** Home requests alone carry Zoom's authenticated context. Forward the cookie
 * into this render as well as setting it on the response, so client navigation
 * and later Server Actions have the same credential. A valid Guest context
 * clears the prior owner; absent/invalid headers preserve ordinary reloads.
 * The explicitly enabled browser test uses one reserved identity; a valid
 * Zoom context, including Guest Mode, always takes precedence over it.
 * No SDK capability or OAuth exchange. */
export function refreshZoomHostCookie(request: NextRequest, headers: Headers): string | null | undefined {
  if (request.method !== "GET" || request.nextUrl.pathname !== "/embed/zoom") return undefined;
  // Client navigations/polls carry no Zoom context and retain the credential.
  if (request.headers.get("rsc") === "1" || request.headers.has("next-router-state-tree")) return undefined;
  const clientSecret = process.env.ZOOM_CLIENT_SECRET;
  const encrypted = request.headers.get("x-zoom-app-context");
  if (clientSecret && encrypted !== null) headers.delete("x-zoom-app-context");
  const context = clientSecret && encrypted !== null ? decryptZoomContext(encrypted, clientSecret) : null;
  const testHost = process.env.ZOOM_TEST_HOST_ENABLED === "1" && request.nextUrl.searchParams.has("zoom_test");
  if (!context && !testHost) return undefined;
  // Presence enables the one shared identity. The value is never an id or a
  // secret; even repeated/empty parameters cannot mint another workspace.
  const uid = context ? context.uid : ZOOM_TEST_HOST_UID;
  const pepper = process.env.API_TOKEN_PEPPER;
  const cookieSecret = process.env.PARTICIPANT_COOKIE_SECRET;
  if (uid && (!pepper || !cookieSecret)) return undefined;
  const value = uid ? signZoomHostCookie(hashZoomUser(uid, pepper!), cookieSecret!) : null;
  // NextRequest owns its parsed cookie jar; changing it changes only the
  // server-forwarded Cookie header, never the caller's supplied context.
  if (value) request.cookies.set(ZOOM_HOST_COOKIE, value);
  else request.cookies.delete(ZOOM_HOST_COOKIE);
  const cookie = request.headers.get("cookie");
  if (cookie) headers.set("cookie", cookie);
  else headers.delete("cookie");
  return value;
}

export function setZoomHostCookie(response: NextResponse, value: string | null | undefined): void {
  if (value === undefined) return;
  response.cookies.set(ZOOM_HOST_COOKIE, value ?? "", { ...zoomHostCookieOptions,
    maxAge: value ? zoomHostCookieOptions.maxAge : 0 });
}

/** The Meet host cookie slides: a full load of the Meet panel re-signs a valid
 *  one for another 30 days (owner, 2026-10-02). It is minted only by
 *  `/embed/meet/sign-in` after a verified Google ID token; here an existing
 *  signature is merely extended, never created, and only while Meet sign-in is
 *  configured (the client ID — Google Identity Services needs no secret). */
export function refreshMeetHostCookie(request: NextRequest): string | undefined {
  if (request.method !== "GET" || request.nextUrl.pathname !== "/embed/meet") return undefined;
  if (request.headers.get("rsc") === "1" || request.headers.has("next-router-state-tree")) return undefined;
  const secret = process.env.PARTICIPANT_COOKIE_SECRET;
  if (!secret || !process.env.GOOGLE_OAUTH_CLIENT_ID?.trim()) return undefined;
  const credential = readZoomHostCookie(request.cookies.get(MEET_HOST_COOKIE)?.value, secret, Date.now(), "meet");
  return credential ? signZoomHostCookie(credential.userHash, secret, Date.now(), "meet") : undefined;
}

export function setMeetHostCookie(response: NextResponse, value: string | undefined): void {
  if (value) response.cookies.set(MEET_HOST_COOKIE, value, meetHostCookieOptions);
}

