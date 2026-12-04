import type { Metadata } from "next";
import { SignIn } from "@clerk/nextjs";
import { Empty, EmptyBody, EmptyFine, EmptyTitle, Screen } from "@/components/kit";
import { FREE } from "@/lib/plan";

/** Clerk's own sign-in, wearing the design (`src/lib/clerk-appearance.ts`).
 *  The audience never sees this screen: joining a room needs no account.
 *
 *  `noindex` because the pages that should answer a search for this product are
 *  the ones that describe it. An indexed sign-in form competes with them for
 *  the brand query and tells a stranger nothing. */
export const metadata: Metadata = {
  title: "Sign in",
  description: "Sign in to open a room and run its Q&A.",
  robots: { index: false, follow: true },
};
export default async function SignInPage({ searchParams }: { searchParams: Promise<{ redirect_url?: string }> }) {
  const keeping = (await searchParams).redirect_url === "/keep";
  return (
    <Screen>
      <Empty center middle>
        <EmptyTitle>{keeping ? "Sign in to keep your rooms." : "Sign in to run a room."}</EmptyTitle>
        <EmptyBody>
          {keeping ? "After signing in, choose your organization and confirm to keep your rooms."
            : <>Hosting needs an account. Joining one never does — your audience opens the link on a phone and starts asking.</>}
        </EmptyBody>
        <SignIn {...(keeping ? { forceRedirectUrl: "/keep", signUpForceRedirectUrl: "/keep" } : {})} />
        <EmptyFine>
          {FREE.planName} plan &middot;{" "}
          {FREE.openRoomLimit === 1 ? "one room at a time" : `up to ${FREE.openRoomLimit} rooms at once`}{" "}
          &middot; up to {FREE.participantCap.toLocaleString("en-US")} people
        </EmptyFine>
      </Empty>
    </Screen>
  );
}
