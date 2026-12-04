import "dotenv/config";
import { readSeed, remove } from "./support/seeded";

/* Deleting the workspace takes the room, its participants, its questions and
   its votes with it — the cascade the migration declares, and the one the
   integration suite pins. */

export default async function globalTeardown(): Promise<void> {
  const { workspaceId, orgWorkspaceId } = readSeed();
  await remove("workspaces", `id=eq.${workspaceId}`);
  await remove("workspaces", `id=eq.${orgWorkspaceId}`);
}
