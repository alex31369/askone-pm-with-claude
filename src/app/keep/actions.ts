"use server";

import { revalidatePath } from "next/cache";
import { NotAllowed } from "@/lib/authz";
import { assertSameOrigin } from "@/lib/request";
import { keepZoomRooms, ZoomKeepSignInRequired, ZoomKeepTargetChanged, ZoomKeepUnavailable } from "@/lib/zoom-keep";
import { readZoomKeepTicket } from "@/lib/zoom-keep-cookie";

export async function confirmZoomKeep(expectedWorkspaceId: string): Promise<{ error: string } | { ok: true }> {
  await assertSameOrigin();
  const ticket = await readZoomKeepTicket();
  if (!ticket) return { error: "This keep link has expired or was already used. Get a new one from the AskOne panel in your meeting." };
  try {
    // The client id binds the confirmation it saw; only the verified session
    // resolves the actual target and allowance. A changed org must be reviewed.
    await keepZoomRooms(ticket, expectedWorkspaceId);
    revalidatePath("/rooms");
  } catch (error) {
    if (error instanceof ZoomKeepSignInRequired) return { error: "Sign in again, then return to this page to keep your rooms." };
    if (error instanceof ZoomKeepUnavailable) return { error: "This keep link has expired or was already used. Get a new one from the AskOne panel in your meeting." };
    if (error instanceof ZoomKeepTargetChanged) return { error: "Your organization changed. Review this page again before keeping the rooms." };
    if (error instanceof NotAllowed) return { error: "Choose an organization where you can manage rooms." };
    throw error;
  }
  // The client navigates. A redirect thrown from an action called outside a
  // form rejects the caller's promise, so `attempt` reported a completed keep
  // as a failure (L1 round 1). Clearing the ticket cookie here would also
  // rerender /keep around a consumed ticket; it is left to expire instead —
  // the ticket is single-use in SQL, so the stale cookie authorizes nothing.
  return { ok: true };
}
