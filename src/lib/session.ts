import { auth } from "@clerk/nextjs/server";
import type { Caller } from "./authz";
import { entitlementsFrom, FREE, type Entitlements } from "./plan";

/* The one seam between us and Clerk: verify, never decode.
   `auth()` verifies the session server-side on every request; nothing else in
   the app reads a claim, and no route sees a raw token.

   It carries two things, because Clerk answers both from the same verified
   session: *who* the caller is (`current`), and *what their plan allows*
   (`entitlements` → `has({ feature })`). Keeping them on one seam is
   what lets a test put a caller and a plan on the request together without a
   Clerk key or a checkout.

   Tests substitute a verifier here rather than a Clerk key. */

export type SessionVerifier = {
  current(): Promise<Caller | null>;
  /** What the caller's plan allows. Free when nobody is signed in. */
  entitlements(): Promise<Entitlements>;
};

const clerkVerifier: SessionVerifier = {
  async current() {
    const { userId, orgId, orgRole } = await auth();
    if (!userId) return null;
    return { userId, orgId: orgId ?? null, orgRole: orgRole ?? null };
  },

  async entitlements() {
    const { userId, has } = await auth();
    if (!userId || !has) return FREE;
    // `has` is Clerk's own entitlement test, read from the verified session
    // token — never from our database.
    return entitlementsFrom((feature) => has({ feature }));
  },
};

let verifier: SessionVerifier = clerkVerifier;

/** Used by the authenticated harnesses; never by application code. */
export function setSessionVerifier(next: SessionVerifier | null): void {
  verifier = next ?? clerkVerifier;
}

export function currentCaller(): Promise<Caller | null> {
  return verifier.current();
}

export function currentEntitlements(): Promise<Entitlements> {
  return verifier.entitlements();
}
