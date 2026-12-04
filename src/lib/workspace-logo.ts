import "server-only";
import { requireWorkspaceAccess, type Caller, type WorkspaceRef } from "./authz";
import { db } from "./db";

/** Member metadata is always resolved against the owning workspace. Bytes are
 * public only through their random key, never through a caller-supplied owner. */
export async function workspaceLogo(workspace: WorkspaceRef, caller: Caller) {
  requireWorkspaceAccess(workspace, caller, "room:manage");
  const { data, error } = await db().from("workspace_logos").select("key").eq("workspace_id", workspace.id).maybeSingle();
  if (error) throw error;
  return data?.key ?? null;
}
