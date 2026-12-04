"use client";

import { useActionState, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { Plus } from "lucide-react";
import { openRoom, type OpenRoomState } from "@/app/actions";
import { attempt } from "@/lib/action-call";
import { Btn, Choice, ChoiceMore, Choices, Cluster, Field, FieldDateTime, FieldError, FieldGroup, FieldLine, Icon, Label, Overlay, PageHead, PanelTitle, type OverlayHandle } from "@/components/kit";
import { MODERATION_CHOICES } from "@/lib/moderation-copy";
import { MAX_PREPARED_ROOMS, MAX_ROOM_NAME } from "@/lib/limits";
import { roomRequestKey } from "@/lib/room-request";
import { roomName, roomSchedule } from "@/lib/validation";
import type { ModerationMode } from "@/lib/rooms";

/** The same attempt keeps its request id after an uncertain response. Changing
 * any field (including intent) starts a fresh attempt; SQL owns both quotas. */
type OpenRoomFormProps = { disabled?: boolean; preparedDisabled?: boolean; limit?: number };

/** A dialog (owner, `2026-11-07`: "this should be a popup"), and it closes once
 * the room exists: until then a created room left the form open above the
 * list, with nothing saying it had worked (owner, the same day). Closing by any
 * path keeps the dialog, its draft and its request identity mounted, so
 * reopening an uncertain attempt cannot create a second room; while a create
 * is in flight nothing but the form's own outcome closes it. */
export function NewRoom({ actions, ...props }: OpenRoomFormProps & { actions?: ReactNode }) {
  const [shown, setShown] = useState(false);
  const [pending, setPending] = useState(false);
  const dialog = useRef<OverlayHandle>(null);
  return <>
    <PageHead title="Rooms"><Cluster>{actions}<Btn variant="primary" tap aria-haspopup="dialog"
      aria-expanded={shown} aria-controls="new-room-form" onClick={() => setShown(true)}>
      <Icon glyph={Plus} /> New room</Btn></Cluster></PageHead>
    <Overlay ref={dialog} id="new-room-form" presentation="dialog" label="New room" open={shown}
      title={<PanelTitle>New room</PanelTitle>} undismissable={pending} closeDisabled={pending}
      onClose={() => setShown(false)}>
      <OpenRoomForm {...props} onClose={() => dialog.current?.close()} onCreated={() => setShown(false)}
        onPendingChange={setPending} />
    </Overlay>
  </>;
}

/** Enter submits the form's first button. When a start time asks for Save as
 *  upcoming and saving is refused, that first button is Open now, so Enter
 *  would open the room live and drop the time the person typed (review round
 *  1, `2026-11-07`). Enter then does nothing; Open now stays one deliberate
 *  press away. Every other fallback keeps Enter. */
export function enterSubmits(wanted: "open" | "prepare", defaultIntent: "open" | "prepare") {
  return !(wanted === "prepare" && defaultIntent === "open");
}

export function OpenRoomForm({ disabled, preparedDisabled = false, limit = 1, onClose, onCreated, onPendingChange }: OpenRoomFormProps & {
  onClose?: () => void;
  /** Runs after the server confirmed the room; the dialog closes on it. */
  onCreated?: () => void;
  onPendingChange?: (pending: boolean) => void;
}) {
  const request = useRef<{ key: string; id: string } | null>(null);
  const intent = useRef<HTMLInputElement>(null);
  const [name, setName] = useState("");
  // AI is the default (owner, `2026-09-21`). It is the only one of the three
  // that protects a room without asking anyone to watch it, and a host who
  // wants neither protection nor work has to say so deliberately.
  const [moderation, setModeration] = useState<ModerationMode>("ai");
  const [startsAt, setStartsAt] = useState("");
  const reasonId = useId();
  // Supplying Starts makes saving the default; otherwise opening is. When the
  // plan's quota refuses that default and the other action still works, the
  // available one leads instead: it is the primary and Enter's target, and the
  // refused one follows as a disabled secondary with its reason beside it. A
  // refused primary beside a ghost that works made the one action left look
  // like the lesser one (design review `2026-11-06`). Both refused: the
  // default keeps the lead, disabled, which is what a disabled primary is for.
  const unavailable = (mode: "open" | "prepare") => mode === "open" ? Boolean(disabled) : preparedDisabled;
  const wanted = startsAt ? "prepare" : "open";
  const other = wanted === "open" ? "prepare" : "open";
  const defaultIntent = unavailable(wanted) && !unavailable(other) ? other : wanted;
  const enterBlocked = !enterSubmits(wanted, defaultIntent);
  const [state, formAction, pending] = useActionState<OpenRoomState, FormData>(
    async (previous, form) => {
      const startsTz = Intl.DateTimeFormat().resolvedOptions().timeZone;
      form.set("startsTz", startsTz);
      const mode = form.get("intent");
      if (!roomName.safeParse(form.get("name")).success) return { error: "Choose a shorter room name." };
      if (mode === "prepare" && !roomSchedule.safeParse({ startsAt: form.get("startsAt"), startsTz }).success) {
        return { error: "Enter a valid start date and time zone." };
      }
      // The key *is* the retry rule: same payload, same id, so SQL replays the
      // room already made; different payload, new id, so a changed mind makes a
      // different room. Nothing else may reset it — a reset on every keystroke
      // would mint a fresh id for an edit the server never sees, which is how
      // an uncertain Open now plus a nudge of Starts opened a second room.
      const key = roomRequestKey(mode === "prepare" ? "prepare" : "open", {
        name: String(form.get("name") ?? ""),
        moderation: String(form.get("moderation")) as ModerationMode,
        startsAt: String(form.get("startsAt") ?? ""),
        startsTz,
      });
      if (!request.current || request.current.key !== key) request.current = { key, id: crypto.randomUUID() };
      form.set("requestId", request.current.id);
      const result = await attempt(() => openRoom(previous, form));
      if (!result.error) {
        request.current = null;
        setName("");
        setStartsAt("");
        setModeration("ai");
        onCreated?.();
      }
      return result;
    }, {},
  );
  useEffect(() => { onPendingChange?.(pending); }, [pending, onPendingChange]);
  const openLimit = limit === 1
    ? "Close the open room first — Free is one room at a time"
    : `Close a room first — your plan allows ${limit} open at once`;
  const preparedLimit = `All ${MAX_PREPARED_ROOMS} upcoming slots are in use. Open or delete an upcoming room first`;
  const order = defaultIntent === "prepare" ? ["prepare", "open"] as const : ["open", "prepare"] as const;
  const button = (mode: "open" | "prepare") => <Btn key={mode} type="submit" data-intent={mode} formNoValidate={mode === "open"}
    variant={mode === defaultIntent ? "primary" : "ghost"} tap
    disabled={pending || unavailable(mode)}
    aria-describedby={unavailable(mode) ? `${reasonId}-${mode}` : undefined}>
    {mode === "open" ? "Open now" : "Save as upcoming"}
  </Btn>;

  return (
    <Field as="form" id="open-room" aria-label="New room" action={formAction} inline stacked
      onKeyDown={(event) => {
        if (enterBlocked && event.key === "Enter" && (event.target as HTMLElement).tagName === "INPUT") event.preventDefault();
      }}
      onSubmitCapture={(event) => {
        const submitter = (event.nativeEvent as SubmitEvent).submitter;
        const chosenIntent = submitter?.getAttribute("data-intent");
        if (intent.current) intent.current.value = chosenIntent === "prepare" || chosenIntent === "open" ? chosenIntent : defaultIntent;
      }}
      input={<>
        <input ref={intent} type="hidden" name="intent" defaultValue={defaultIntent} />
        <input type="hidden" name="startsTz" value="" />
        <input type="hidden" name="moderated-present" value="1" />
        <input type="hidden" name="moderation" value={moderation} />
        <FieldGroup label="Name">
          <FieldLine name="name" value={name} onChange={(e) => setName(e.target.value)} maxLength={MAX_ROOM_NAME}
            placeholder="Name this room" aria-label="Room name" disabled={pending} data-overlay-autofocus="" />
        </FieldGroup>
        <FieldDateTime label="Starts (optional)" name="startsAt" value={startsAt} onChange={(e) => setStartsAt(e.target.value)}
          disabled={pending}
          hint={preparedDisabled ? "A start time needs Save as upcoming."
            : "Adding a start time makes Save as upcoming the default. The room will not open automatically."} />
        <div className="field__group">
          <Label>Moderation</Label>
          {/* Same three sentences as the room's own console, from one module.
              Here they matter more: this is where most hosts meet the choice,
              once, before a room has ever had a question in it. */}
          <Choices label="Moderation mode">
            {MODERATION_CHOICES.map(choice => <Choice key={choice.mode}
              selected={moderation === choice.mode}
              title={choice.title}
              hint={choice.hint}
              badge={"badge" in choice ? choice.badge : undefined}
              more={"more" in choice ? <ChoiceMore title={choice.more.title}>
                {choice.more.body.map(line => <p key={line}>{line}</p>)}
              </ChoiceMore> : undefined}
              disabled={pending}
              onClick={() => setModeration(choice.mode)} />)}
          </Choices>
        </div>
      </>}
      send={<Cluster>
        {/* Native Enter submission follows the first button, so its order and
            emphasis change together. Both choices keep their own quota. The
            available actions come first and Cancel after them; a refused one
            sits last, its reason beside it rather than under Cancel. */}
        {order.filter(mode => !unavailable(mode)).map(button)}
        {onClose && <Btn type="button" variant="ghost" tap disabled={pending} onClick={onClose}>Cancel</Btn>}
        {order.filter(unavailable).map(mode => <Cluster key={mode}>
          {button(mode)}
          <span className="field__hint" id={`${reasonId}-${mode}`}>{mode === "open" ? openLimit : preparedLimit}.</span>
        </Cluster>)}
      </Cluster>}
      meta={<>
        {pending && <span role="status">Saving room…</span>}
        {state.error && <FieldError>{state.error}</FieldError>}
      </>}
    />
  );
}
