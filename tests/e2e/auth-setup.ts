import "dotenv/config";
import { clerkSetup } from "@clerk/testing/playwright";
import {
  ensureMembership,
  ensureOrganization,
  ensureUser,
  forcesOrganizationSelection,
  organizationOf,
  organizationRoles,
  resetHost,
  seedClosedRoom,
  testEmails,
  writeAuthSeed,
} from "./support/host";

/* Everything the authenticated mile needs before a browser opens.
 *
 * `clerkSetup()` runs **here**, in Playwright's global setup, and not in a
 * setup project: it fetches the testing token into `process.env`, and a worker
 * only inherits the environment of the process that spawned it. Global setup
 * runs before any worker exists, so every worker gets the token; a setup
 * project runs *in* a worker, and the next worker would start without it.
 *
 * Then: three test accounts on the development instance, their state cleared,
 * and one closed room belonging to A so the isolation spec has something to be
 * refused without waiting on another spec to have run.
 *
 * The third account is a **moderator** in host A's organization.
 * The role is read off the instance rather than assumed: `org:moderator` is a
 * *renamed* default member role (step 1), so an instance that
 * skipped that step has no moderator to be, and the moderator specs skip rather
 * than fail on somebody else's configuration. */

const ROOM_A = "Host A's own session";

export default async function globalSetup(): Promise<void> {
  const { a, b } = testEmails();
  const [local, domain] = a.split("@");
  const moderatorEmail = `${local.replace("+clerk_test", ".mod+clerk_test")}@${domain}`;

  await clerkSetup();

  const hostA = { email: a, userId: await ensureUser(a), orgId: null as string | null };
  const hostB = { email: b, userId: await ensureUser(b), orgId: null as string | null };
  const moderator = {
    email: moderatorEmail,
    userId: await ensureUser(moderatorEmail),
    orgId: null as string | null,
  };

  if (await forcesOrganizationSelection()) {
    // The instance makes every session pick an organization first, so the
    // accounts arrive with one already — and that organization's workspace is
    // the one the app will resolve for them.
    hostA.orgId = await ensureOrganization(hostA.userId, "AskOne e2e — host A");
    hostB.orgId = await ensureOrganization(hostB.userId, "AskOne e2e — host B");
  } else {
    hostA.orgId = await organizationOf(hostA.userId);
    hostB.orgId = await organizationOf(hostB.userId);
  }

  // The moderator belongs to host A's organization, so the two of them are
  // looking at the same rooms with different powers. Without an organization
  // there is nothing to be a moderator of, and the moderator specs skip.
  if (hostA.orgId) {
    const roles = await organizationRoles();
    const moderatorRole = roles.includes("org:moderator") ? "org:moderator" : null;
    if (moderatorRole) {
      await ensureMembership(hostA.orgId, moderator.userId, moderatorRole);
      moderator.orgId = hostA.orgId;
    }
  }

  // A run starts from nothing: every host's workspaces go, with everything they
  // own. `resetHost` cascades, exactly as deleting a workspace does in the app.
  await resetHost(hostA.userId, hostA.orgId);
  await resetHost(hostB.userId, hostB.orgId);

  const otherRoomCode = await seedClosedRoom(hostA, ROOM_A);

  writeAuthSeed({
    hostA,
    hostB,
    moderator,
    otherRoomCode,
    otherRoomName: ROOM_A,
    // The journey opens its room through the form, whose "Hold questions for a
    // moderator" box is ticked by default, so the room it gets
    // holds questions. The spec reads this rather than assuming.
    moderated: true,
  });
}
