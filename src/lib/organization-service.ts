import "server-only";
import { clerkClient } from "@clerk/nextjs/server";

export async function verifiedEmail(userId: string): Promise<string | null> {
  const user = await (await clerkClient()).users.getUser(userId);
  const primary = user.emailAddresses.find(email => email.id === user.primaryEmailAddressId);
  return primary?.verification?.status === "verified" ? primary.emailAddress : null;
}
