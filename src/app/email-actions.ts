"use server";
import { revalidatePath } from "next/cache";
import { assertSameOrigin } from "@/lib/request";
import { currentWorkspace, resolveRoom } from "@/lib/rooms";
import { hasPermission } from "@/lib/authz";
import { deliverCloseEmail, recipientHash } from "@/lib/close-email";
import { db } from "@/lib/db";
import { roomCode } from "@/lib/validation";

export async function retryCloseEmail(code: string): Promise<{ message: string } | { error: string }> {
  await assertSameOrigin();
  const resolved = await resolveRoom(roomCode.parse(code));
  const current = await currentWorkspace();
  // Not-found and not-owned are one answer: a host of
  // another organization learns nothing about this code from here.
  if (!resolved || !current || !hasPermission(resolved.workspace, current.caller, "room:manage")) {
    return { error: "Room not found." };
  }
  if (resolved.room.status !== "closed" || !resolved.room.closed_at) return { error: "This room has no closing email." };
  const { data, error } = await db().from("close_emails").select("*")
    .eq("room_id", resolved.room.id).eq("closed_at", resolved.room.closed_at).eq("recipient_hash", recipientHash(current.caller.userId))
    .order("closed_at", { ascending: false }).limit(1).maybeSingle();
  if (error) throw error;
  if (!data) return { error: "Only the host who closed this room can retry its email." };
  const message = await deliverCloseEmail(data, current.caller.userId, resolved.workspace.id, resolved.room.code);
  revalidatePath(`/rooms/${resolved.room.code}`);
  return { message };
}
