"use client";

import { useState, useTransition } from "react";
import { updatePreparedRoom } from "@/app/actions";
import { attempt } from "@/lib/action-call";
import { MAX_ROOM_NAME } from "@/lib/limits";
import { preparedRoomInput, roomSchedule } from "@/lib/validation";
import { Btn, Cluster, Field, FieldDateTime, FieldError, FieldGroup, FieldLine } from "@/components/kit";

export function PreparedRoomEditor({ code, name, startsAt, startsTz }: {
  code: string; name: string; startsAt: string; startsTz: string | null;
}) {
  const [draftName, setName] = useState(name);
  const [draftStarts, setStarts] = useState(startsAt);
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  return <Field as="form" inline stacked aria-label="Upcoming room details"
    onChange={() => setSaved(false)}
    onSubmit={(event) => {
      event.preventDefault();
      const input = { name: draftName, startsAt: draftStarts,
        startsTz: startsTz ?? Intl.DateTimeFormat().resolvedOptions().timeZone };
      if (!preparedRoomInput.safeParse(input).success || !roomSchedule.safeParse(input).success) {
        setError("Check the room name and start date.");
        return;
      }
      setError(null);
      start(async () => {
        const result = await attempt(() => updatePreparedRoom(code, input));
        if ("error" in result) setError(result.error);
        else setSaved(true);
      });
    }}
    input={<>
      <FieldGroup label="Room name"><FieldLine value={draftName} onChange={(e) => setName(e.target.value)}
        maxLength={MAX_ROOM_NAME} aria-label="Room name" disabled={pending} /></FieldGroup>
      <FieldDateTime label="Starts (optional)" step="any" value={draftStarts}
        onChange={(e) => setStarts(e.target.value)} disabled={pending}
        hint={`${startsTz ?? "Your browser's time zone"}. This time is a label; the room opens when you choose Open now.`} />
    </>}
    send={<Cluster><Btn variant="ghost" tap type="submit" disabled={pending}>{pending ? "Saving…" : "Save details"}</Btn>
      {saved && <span role="status">Saved</span>}</Cluster>}
    meta={error && <FieldError>{error}</FieldError>}
  />;
}
