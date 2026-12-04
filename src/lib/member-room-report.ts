import "server-only";
import { requireWorkspaceAccess, type Caller } from "./authz";
import { db } from "./db";
import { roomReport, type RoomReport } from "./room-report";
import type { resolveRoom } from "./rooms";

/** Read-only reporting has its own permission boundary. The console composes
 * its survey-management props from this result within the same request; it
 * must not fetch a second room_report that could describe a different moment. */
export async function roomReportForRoom(
  resolved: NonNullable<Awaited<ReturnType<typeof resolveRoom>>>,
  caller: Caller,
): Promise<RoomReport> {
  requireWorkspaceAccess(resolved.workspace, caller, "room:read");
  const { data, error } = await db().rpc("room_report", { p_room_id: resolved.room.id });
  if (error) throw error;
  return roomReport.parse(data);
}
