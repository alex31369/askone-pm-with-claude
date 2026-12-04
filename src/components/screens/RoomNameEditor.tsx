"use client";

import { updateRoomName } from "@/app/actions";
import { attempt } from "@/lib/action-call";
import { MAX_ROOM_NAME, roomName } from "@/lib/validation";
import { InlineEdit } from "@/components/kit";

/** HostRoom renders this only under room:manage and only after preparation:
 * prepared rooms save name and Starts together in PreparedRoomEditor. */
export function RoomNameEditor({ code, name }: { code: string; name: string }) {
  return <InlineEdit label="Room name" inputLabel="Room name" editLabel="Edit room name"
    value={name} canEdit maxLength={MAX_ROOM_NAME} onSave={async draft => {
      if (!roomName.safeParse(draft).success) return "A room name is at most 80 characters.";
      const result = await attempt(() => updateRoomName(code, draft));
      return "error" in result ? result.error : null;
    }} />;
}
