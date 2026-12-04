import "dotenv/config";
import { readAuthSeed, resetHost } from "./support/host";

/* The rooms, participants, questions, votes and bans the run made, gone with
   the workspaces that owned them. The Clerk users and their organizations stay:
   they are the fixture, they hold no data of their own, and creating them on
   every run would leave a pile on the development instance. */

export default async function globalTeardown(): Promise<void> {
  const { hostA, hostB } = readAuthSeed();
  await resetHost(hostA.userId, hostA.orgId);
  await resetHost(hostB.userId, hostB.orgId);
}
