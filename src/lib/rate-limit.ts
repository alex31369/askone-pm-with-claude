import "server-only";
import { createHash } from "node:crypto";
import { db } from "./db";

/** Consume after verified identity or admission; no IP addresses stored. */
export async function rateLimit(workspaceId: string, actor: string, surface: string, limit: number) {
  const { data, error } = await db().rpc("consume_action_limit", {
    p_workspace_id: workspaceId,
    p_actor_hash: createHash("sha256").update(actor).digest("hex"),
    p_surface: surface, p_limit: limit,
  });
  if (error) throw error;
  return data > 0
    ? { error: `Please wait ${data} seconds before trying again.`, retryAfter: data }
    : null;
}
