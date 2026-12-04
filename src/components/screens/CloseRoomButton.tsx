"use client";

import { useId, useRef, useState, useTransition } from "react";
import { closeRoom } from "@/app/actions";
import { Btn, Cluster, FieldError, Icon, Label, Overlay, PanelNote, type OverlayHandle } from "@/components/kit";
import { attempt } from "@/lib/action-call";
import { ROOM_ACTIONS, roomClosePrompt } from "./room-actions";

/** Closing always asks first. A live revealed survey makes the disclosure
 * explicit because closing publishes its results to every phone and the wall.
 *
 * The destructive tier, trigger and confirm alike (owner, `2026-10-06`), as in
 * the meeting host panel: a destructive confirm is never the amber primary,
 * and Cancel stays ghost and keeps the initial focus. Rendered only under
 * `room:manage` (`roomActionsFor`), the permission `closeRoom` checks. */
export function CloseRoomButton({ roomId, revealing }: { roomId: string; revealing: boolean }) {
  const [asking, setAsking] = useState(false);
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const dialog = useRef<OverlayHandle>(null);
  const descriptionId = useId();
  const action = ROOM_ACTIONS.find(entry => entry.id === "close")!;
  const prompt = roomClosePrompt(revealing);

  return <>
    <Btn variant="danger" size="sm" tap data-room-action={action.id}
      aria-haspopup="dialog" aria-expanded={asking} aria-disabled={pending || undefined}
      onClick={() => { if (!pending) { setError(null); setAsking(true); } }}>
      <Icon glyph={action.glyph} size={15} /> {action.label}
    </Btn>
    <Overlay ref={dialog} presentation="dialog" open={asking} undismissable={pending} label={prompt.label} describedBy={descriptionId}
      title={<Label bright>{prompt.title}</Label>} closeDisabled={pending}
      onClose={() => setAsking(false)}>
      <PanelNote id={descriptionId}>{prompt.description}</PanelNote>
      <Cluster>
        <Btn variant="danger" size="sm" tap disabled={pending} onClick={() => {
          setError(null);
          start(async () => {
            const form = new FormData();
            form.set("roomId", roomId);
            const result = await attempt(() => closeRoom(form));
            if ("error" in result) setError(result.error);
            else dialog.current?.close();
          });
        }}>{pending ? "Closing…" : action.label}</Btn>
        <Btn variant="ghost" size="sm" tap disabled={pending} data-overlay-autofocus onClick={() => dialog.current?.close()}>Cancel</Btn>
      </Cluster>
      {error && asking && <FieldError>{error}</FieldError>}
    </Overlay>
    {error && !asking && <FieldError>{error}</FieldError>}
  </>;
}
