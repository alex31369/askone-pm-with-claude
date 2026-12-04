import { Btn, Cluster, LanderLink, LanderMark, LanderNav } from "@/components/kit";

/** The bar across every public page: the landing and pricing render it
 *  themselves; docs, the legal pages and support get it from `PublicLayout`.
 *
 *  One component because two pages disagreeing about their own navigation is
 *  the kind of thing nobody notices until a screenshot lands: `/pricing` used
 *  to offer "Home · Your rooms" while `/` offered "Pricing · Sign in · Start
 *  free", so a visitor's way in vanished the moment they looked at the price.
 *  (`2026-09-04`.)
 *
 *  It takes `signedIn` rather than reading the session itself, so it stays a
 *  plain component and the page that renders it keeps the one `auth()` call. */
export function SiteNav({
  signedIn,
  current,
}: {
  signedIn: boolean;
  /** The page rendering it, so a link never points at itself. */
  current?: "home" | "pricing";
}) {
  // Owner, `2026-10-06`: the same bar on every public page, "AskOne · Pricing ·
  // Sign in · Start free". The mark is the way home, so there is no separate
  // Home link; signed in, it goes to the organization's rooms (where `/` would
  // redirect anyway), beside Pricing and the Your rooms button. Owner,
  // `2026-11-08`: Pricing and Sign in are text links, so the one boxed control
  // in the bar is its primary (`design/README.md`, button variants).
  return (
    <LanderNav>
      <LanderMark>
        <a href={signedIn ? "/rooms" : "/"}>AskOne</a>
      </LanderMark>
      <Cluster push as="span">
        {current !== "pricing" && (
          <LanderLink href="/pricing">Pricing</LanderLink>
        )}
        {signedIn ? (
          <Btn variant="primary" size="sm" href="/rooms">
            Your rooms
          </Btn>
        ) : (
          <>
            <LanderLink href="/sign-in">Sign in</LanderLink>
            <Btn variant="primary" size="sm" href="/sign-up">
              Start free
            </Btn>
          </>
        )}
      </Cluster>
    </LanderNav>
  );
}
