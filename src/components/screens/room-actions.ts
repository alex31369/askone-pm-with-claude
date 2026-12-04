import { Copy, Download, Link, Monitor, Plus, Square, Trash, type LucideIcon } from "lucide-react";
import type { Permission } from "@/lib/authz";
import type { RoomStatus } from "@/lib/rooms";

type RoomAction = {
  id: "projector" | "export-qa" | "export-surveys" | "export-answers-link" | "open" | "close" | "reopen" | "delete" | "duplicate";
  label: string;
  glyph: LucideIcon;
  /** null explicitly denotes the public projector; it checks no member permission. */
  permission: Extract<Permission, "room:manage"> | null;
  statuses: readonly RoomStatus[];
};

/** One action vocabulary for the console and dashboard. Permission values are
 * the exact server guards, not roles or neighbouring capabilities. The unit
 * suite invokes the real actions/export handlers and pins that correspondence. */
export const ROOM_ACTIONS = [
  { id: "projector", label: "Open projector", glyph: Monitor, permission: null, statuses: ["prepared", "open", "closed"] },
  { id: "export-qa", label: "Export Q&A", glyph: Download, permission: "room:manage", statuses: ["open", "closed"] },
  { id: "export-surveys", label: "Export surveys", glyph: Download, permission: "room:manage", statuses: ["prepared", "open", "closed"] },
  { id: "export-answers-link", label: "Copy answers link", glyph: Link, permission: "room:manage", statuses: ["closed"] },
  // After the reads and before the lifecycle actions: the projector stays the
  // first thing Tab reaches in the row menu, which the overlay suite pins.
  { id: "duplicate", label: "Duplicate", glyph: Copy, permission: "room:manage", statuses: ["prepared", "open", "closed"] },
  { id: "open", label: "Open now", glyph: Plus, permission: "room:manage", statuses: ["prepared"] },
  { id: "close", label: "Close room", glyph: Square, permission: "room:manage", statuses: ["open"] },
  { id: "reopen", label: "Reopen for participants", glyph: Plus, permission: "room:manage", statuses: ["closed"] },
  { id: "delete", label: "Delete room", glyph: Trash, permission: "room:manage", statuses: ["prepared"] },
] as const satisfies readonly RoomAction[];

export type RoomActionEntry = typeof ROOM_ACTIONS[number];

export function roomActionsFor(status: RoomStatus, capabilities: { canManage: boolean }): readonly RoomActionEntry[] {
  const granted: Record<NonNullable<RoomAction["permission"]>, boolean> = {
    "room:manage": capabilities.canManage,
  };
  return ROOM_ACTIONS.filter(action => (action.statuses as readonly RoomStatus[]).includes(status)
    && (action.permission === null || granted[action.permission]));
}

/** The dashboard has no survey DTO, so its description states the possible
 * disclosure. The console knows whether closing will publish live results. */
export function roomClosePrompt(revealing: boolean | undefined) {
  return {
    label: "Close room",
    title: revealing ? "Stop taking questions and show the survey results?" : "Stop taking questions?",
    description: (revealing === undefined
      ? "The questions and link stay, and you can reopen the room. Live surveys close with it, and revealed results go up for everyone."
      : revealing
        ? "The questions and link stay. The live surveys close, and their revealed results become visible to everyone, including on the projector."
        : "The questions and link stay, and you can reopen the room. Live surveys close with it.")
      + " A quiz's correct answer is shown after it closes, only while its results are shared.",
  };
}
