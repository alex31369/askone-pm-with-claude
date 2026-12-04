"use client";

import { updateRoomDescription } from "@/app/actions";
import { attempt } from "@/lib/action-call";
import { InlineEdit } from "@/components/kit";
import { MAX_ROOM_DESCRIPTION } from "@/lib/limits";

/** The shared inline editor keeps room details in place. A moderator sees
 * the description without the pencil because writing needs room:manage. */
export function RoomDescription({ code, description, canManage }: {
  code: string;
  description: string | null;
  canManage: boolean;
}) {
  // An empty read-only description has no content to show.
  if (!description && !canManage) return null;
  return <div className="room-description">
    <InlineEdit label="Description" inputLabel="Room description"
      editLabel={description ? "Edit description" : "Add a description"}
      value={description ?? ""} empty="No description yet." canEdit={canManage}
      multiline maxLength={MAX_ROOM_DESCRIPTION}
      placeholder="What this room is for — seen only by the people who run it."
      onSave={async draft => {
        const result = await attempt(() => updateRoomDescription(code, draft));
        return "error" in result ? result.error : null;
      }} />
  </div>;
}
