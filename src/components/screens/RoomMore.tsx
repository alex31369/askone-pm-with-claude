"use client";

import type { Room } from "@/lib/rooms";
import { RoomActions } from "./RoomActions";

/** The dashboard presentation of the same actions the console renders. */
export function RoomMore({ room, canManage, deleteOnly = false }: {
  room: Pick<Room, "id" | "code" | "status">; canManage: boolean; deleteOnly?: boolean;
}) {
  return <RoomActions room={room} canManage={canManage} presentation="popover" deleteOnly={deleteOnly} />;
}
