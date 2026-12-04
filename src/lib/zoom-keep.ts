import "server-only";
import { z } from "zod";
import { requireWorkspaceAccess } from "./authz";
import { db } from "./db";
import { callerWorkspace } from "./rooms";
import { currentCaller, currentEntitlements } from "./session";
import { assertSameOrigin } from "./request";
import { hashZoomKeepTicket } from "./zoom-host-crypto";
import { isRetainedZoomRoom, ZOOM_OPEN_MAX_SECONDS } from "./zoom-policy";

export class ZoomKeepUnavailable extends Error {}
export class ZoomKeepSignInRequired extends Error {}
export class ZoomKeepTargetChanged extends Error {}

// This member library reads neither a Zoom host cookie nor a visitor cookie.
// The bearer ticket proves the source; Clerk + room:manage prove the target.
async function keepTarget(expectedWorkspaceId?: string) {
  const caller = await currentCaller();
  if (!caller?.orgId) throw new ZoomKeepSignInRequired("keep_sign_in_required");
  const workspace = await callerWorkspace(caller);
  if (!workspace) throw new ZoomKeepSignInRequired("keep_organization_required");
  requireWorkspaceAccess(workspace, caller, "room:manage");
  if (expectedWorkspaceId !== undefined && workspace.id !== expectedWorkspaceId) {
    throw new ZoomKeepTargetChanged("keep_target_changed");
  }
  return { workspace, entitlements: await currentEntitlements() };
}

export type ZoomKeepRoom = { code: string; name: string; questionCount: number };
export type ZoomKeepPreview = { roomCount: number; rooms: ZoomKeepRoom[]; openRoomCode: string | null; willCloseOpenRoom: boolean };
export async function previewZoomKeep(ticket: string): Promise<ZoomKeepPreview> {
  const target = await keepTarget();
  const hash = hashZoomKeepTicket(ticket);
  if (!hash) throw new ZoomKeepUnavailable("invalid_keep_ticket");
  const source = await db().from("zoom_keep_tickets").select("workspace_id")
    .eq("token_hash", hash).gt("expires_at", new Date().toISOString()).maybeSingle();
  if (source.error) throw source.error;
  if (!source.data) throw new ZoomKeepUnavailable("invalid_keep_ticket");
  const [rooms, open] = await Promise.all([
    db().from("rooms").select("code,name,status,opened_at,closed_at,questionTotals:questions!questions_room_id_fkey(count)")
      .eq("workspace_id", source.data.workspace_id).order("opened_at", { ascending: false }).order("id"),
    db().from("rooms").select("id", { count: "exact", head: true }).eq("workspace_id", target.workspace.id).eq("status", "open"),
  ]);
  if (rooms.error) throw rooms.error;
  if (open.error) throw open.error;
  // SQL runs expiry at confirmation. Preview mirrors it without mutating data
  // from a member GET; a scheduled expiry between the two may reduce this set.
  const now = Date.now();
  const surviving = (rooms.data ?? []).filter(r => isRetainedZoomRoom(r, now));
  const live = surviving.find(r => r.status === "open" && r.opened_at !== null &&
    Date.parse(r.opened_at) + ZOOM_OPEN_MAX_SECONDS * 1000 > now);
  if (!surviving.length) throw new ZoomKeepUnavailable("invalid_keep_ticket");
  return { roomCount: surviving.length,
    rooms: surviving.map(r => ({ code: r.code, name: r.name, questionCount: r.questionTotals[0]?.count ?? 0 })),
    openRoomCode: live?.code ?? null,
    willCloseOpenRoom: !!live && (open.count ?? 0) >= target.entitlements.openRoomLimit };
}

const keptSchema = z.object({ moved: z.number().int().nonnegative(), closedCode: z.string().nullable() });
export async function keepZoomRooms(ticket: string, expectedWorkspaceId?: string): Promise<z.infer<typeof keptSchema>> {
  await assertSameOrigin();
  if (expectedWorkspaceId !== undefined) z.uuid().parse(expectedWorkspaceId);
  const target = await keepTarget(expectedWorkspaceId);
  const hash = hashZoomKeepTicket(ticket);
  if (!hash) throw new ZoomKeepUnavailable("invalid_keep_ticket");
  const { data, error } = await db().rpc("keep_zoom_rooms", {
    p_ticket_hash: hash, p_workspace_id: target.workspace.id, p_open_limit: target.entitlements.openRoomLimit,
  });
  if (error?.code === "PT404") throw new ZoomKeepUnavailable("invalid_keep_ticket");
  if (error) throw error;
  return keptSchema.parse(data);
}
