import type { Metadata } from "next";
import { SignUp } from "@clerk/nextjs";
import { Empty, EmptyBody, EmptyFine, EmptyTitle, Screen } from "@/components/kit";
import { FREE } from "@/lib/plan";

/** The other half of Clerk's own flow, on the same screen shape. `noindex` for
 *  the same reason as sign-in. */
export const metadata: Metadata = {
  title: "Start free",
  description: "Create an account and open your first room. Your audience never needs one.",
  robots: { index: false, follow: true },
};
export default async function SignUpPage({ searchParams }: { searchParams: Promise<{ redirect_url?: string }> }) {
  const keeping = (await searchParams).redirect_url === "/keep";
  return (
    <Screen>
      <Empty center middle>
        <EmptyTitle>{keeping ? "Create an account to keep your rooms." : "Open your first room."}</EmptyTitle>
        <EmptyBody>
          {keeping ? "After signing up, choose your organization and confirm to keep your rooms."
            : <>An account is for hosts. Your audience joins with a six-character code and no account at all.</>}
        </EmptyBody>
        <SignUp {...(keeping ? { forceRedirectUrl: "/keep", signInForceRedirectUrl: "/keep" } : {})} />
        <EmptyFine>
          {FREE.planName} plan &middot;{" "}
          {FREE.openRoomLimit === 1 ? "one room at a time" : `up to ${FREE.openRoomLimit} rooms at once`}{" "}
          &middot; up to {FREE.participantCap.toLocaleString("en-US")} people
        </EmptyFine>
      </Empty>
    </Screen>
  );
}
