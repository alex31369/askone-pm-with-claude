"use client";

import { Fragment, useRef, useState, useTransition } from "react";
import { ChevronDown, Download } from "lucide-react";
import { useRouter } from "next/navigation";
import { closeRoom, deletePreparedRoom, duplicateRoom, openPreparedRoom, reopenRoom } from "@/app/actions";
import { attempt } from "@/lib/action-call";
import type { Room } from "@/lib/rooms";
import { Btn, Cluster, FieldError, Icon, MonoAction, More, type MoreActions } from "@/components/kit";
import { CloseRoomButton } from "./CloseRoomButton";
import { roomActionsFor, roomClosePrompt, type RoomActionEntry } from "./room-actions";

export function RoomActions({ room, canManage, presentation, deleteOnly = false, revealing }: {
  room: Pick<Room, "id" | "code" | "status">;
  canManage: boolean;
  deleteOnly?: boolean;
} & ({ presentation: "console"; revealing: boolean } | { presentation: "popover"; revealing?: never })) {
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const router = useRouter();
  const [copied, setCopied] = useState(false);
  const duplicateRequest = useRef<string | null>(null);
  const entries = roomActionsFor(room.status, { canManage }).filter(action => !deleteOnly || action.id === "delete");

  function run(action: "open" | "close" | "reopen" | "delete" | "duplicate") {
    setError(null);
    start(async () => {
      const form = new FormData();
      form.set("roomId", room.id);
      if (action === "duplicate") {
        duplicateRequest.current ??= crypto.randomUUID();
        form.set("requestId", duplicateRequest.current);
      }
      const result = await attempt(async () => {
        if (action === "open") return openPreparedRoom(form);
        if (action === "close") return closeRoom(form);
        if (action === "delete") return deletePreparedRoom(form);
        if (action === "duplicate") return duplicateRoom(form);
        const reopened = await reopenRoom({}, form);
        return reopened.error ? { error: reopened.error } : { ok: true as const };
      });
      if ("error" in result && result.error) setError(result.error);
      else if (action === "delete") router.push("/rooms");
      else if (action === "duplicate" && "code" in result && typeof result.code === "string") {
        duplicateRequest.current = null;
        router.push(`/rooms/${result.code}`);
      }
    });
  }

  function renderAction(action: RoomActionEntry, more?: MoreActions) {
    const content = <><Icon glyph={action.glyph} size={15} /> {action.label}</>;
    if (action.id === "export-answers-link") return <Btn key={action.id} variant="ghost" size="sm" tap data-room-action={action.id}
      onClick={async () => {
        try { await navigator.clipboard.writeText(new URL(`/r/${room.code}?view=answered`, window.location.origin).href); setCopied(true); more?.close(); }
        catch { setError("Could not copy the answers link. Try again."); }
      }}>{content}</Btn>;
    if (action.id === "projector" || action.id === "export-qa" || action.id === "export-surveys") {
      const href = action.id === "projector" ? `/r/${room.code}/projector`
        : `/rooms/${room.code}/export${action.id === "export-surveys" ? "/surveys" : ""}`;
      return <Btn key={action.id} variant={action.id === "projector" && presentation === "console" && room.status === "open" ? "primary" : "ghost"} size="sm" tap href={href} data-room-action={action.id}
        target={action.id === "projector" ? "_blank" : undefined}
        rel={action.id === "projector" ? "noreferrer" : undefined} onClick={() => more?.close()}>{content}</Btn>;
    }
    if (action.id === "close" && presentation === "console") {
      return <CloseRoomButton key={action.id} roomId={room.id} revealing={revealing} />;
    }
    if (action.id === "delete") {
      return <MonoAction key={action.id} btn danger data-room-action={action.id} disabled={pending}
        onClick={() => more?.confirm({
          label: "Delete upcoming room", title: "Delete this upcoming room?",
          description: "Its link will stop working. Its draft surveys go with it.",
          action: "Delete", danger: true, onConfirm: () => run("delete"),
        })}>{content}</MonoAction>;
    }
    // Rose at rest, as on the console: the same action may not be red in one
    // place and grey in the other (design review `2026-11-06`). The menu's
    // divider and its confirmation keep the distance from the other items.
    if (action.id === "close") return <Btn key={action.id} variant="danger" size="sm" tap disabled={pending} data-room-action={action.id}
      onClick={() => more?.confirm({ ...roomClosePrompt(revealing), action: "Close room", danger: true, onConfirm: () => run("close") })}>{content}</Btn>;
    const id = action.id;
    return <Btn key={id} variant={id === "duplicate" ? "ghost" : "primary"} size="sm" tap
      data-room-action={id} disabled={pending} onClick={() => {
        more?.close(); run(id);
      }}>{pending ? id === "open" ? "Opening…" : id === "duplicate" ? "Duplicating…" : "Reopening…" : content}</Btn>;
  }

  if (!entries.length) return null;
  if (presentation === "popover") return <>
    <More disabled={pending}>{more => entries.map(action => <Fragment key={action.id}>
      {action.id === "close" && <hr className="overlay__rule" />}{renderAction(action, more)}
    </Fragment>)}</More>
    {copied && <span role="status">Answers link copied.</span>}
    {error && <FieldError>{error}</FieldError>}
  </>;

  return <Cluster label="Room actions" className="room-actions">
    {entries.filter(action => action.id !== "delete" && action.id !== "close" && !action.id.startsWith("export-")).map(action => renderAction(action))}
    {entries.some(action => action.id.startsWith("export-")) && <More label="Export"
      trigger={<><Icon glyph={Download} size={15} /> Export <Icon glyph={ChevronDown} size={13} /></>}>
      {more => entries.filter(action => action.id.startsWith("export-")).map(action => renderAction(action, more))}
    </More>}
    {/* Close room stands apart: pushed to the end of the row, behind the
        panel's hairline (owner, `2026-10-06`: "add separator before Close
        room"), as the meeting host panel sets it off. */}
    {entries.some(action => action.id === "close") && <Cluster push className="room-actions__close">{entries.filter(action => action.id === "close").map(action => renderAction(action))}</Cluster>}
    {/* Delete retains its existing More → decision → confirmation distance. */}
    {entries.some(action => action.id === "delete") && <More disabled={pending}>
      {more => entries.filter(action => action.id === "delete").map(action => renderAction(action, more))}
    </More>}
    {copied && <span role="status">Answers link copied.</span>}
    {error && <FieldError>{error}</FieldError>}
  </Cluster>;
}
