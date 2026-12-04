import "dotenv/config";
import { clerkSetup } from "@clerk/testing/playwright";
import { readAuthSeed } from "./support/host";

/** Bounded builder run: reuse existing development test accounts, never create
 * users, change membership, reset workspaces or contact Supabase. */
export default async function setup() {
  if (!process.env.CLERK_SECRET_KEY?.startsWith("sk_test_")) throw new Error("Invoice captures require development Clerk keys.");
  const seed = readAuthSeed();
  if (!seed.hostA.orgId || !seed.moderator.orgId || !seed.hostA.email.includes("+clerk_test")) throw new Error("Existing admin/moderator test accounts required; the coordinator owns setup.");
  await clerkSetup();
}
