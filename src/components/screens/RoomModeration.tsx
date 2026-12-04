"use client";

import { useId, useRef, useState, useTransition } from "react";
import { previewRoomModeration, updateRoomModeration } from "@/app/actions";
import { attempt } from "@/lib/action-call";
import { MODERATION_CHOICES, moderationSummary, moderationVerb } from "@/lib/moderation-copy";
import type { ModerationMode } from "@/lib/rooms";
import type { ModerationConfirmation } from "@/lib/validation";
import { Btn, Choice, ChoiceMore, Choices, Cluster, FieldError, Label, Overlay, PanelNote, PanelPane, Stack, type OverlayHandle } from "@/components/kit";

/** The loaded queue snapshot stays fixed while the host reads it. SQL refuses
 * to apply None if that waiting set changed before confirmation. */
export function RoomModeration({ code, moderated, moderation, canManage }: {
  code: string;
  moderated: boolean;
  moderation?: ModerationMode;
  canManage: boolean;
}) {
  const current = moderation ?? (moderated ? "manual" : "none");
  const [confirmation, setConfirmation] = useState<ModerationConfirmation | null>(null);
  const [target, setTarget] = useState<ModerationMode | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, startLoading] = useTransition();
  const [saving, startSaving] = useTransition();
  const dialog = useRef<OverlayHandle>(null);
  const descriptionId = useId();

  function choose(mode: ModerationMode) {
    if (mode === current || loading || saving) return;
    setError(null);
    setTarget(mode);
    startLoading(async () => {
      const result = await attempt(() => previewRoomModeration(code));
      if ("error" in result) setError(result.error);
      else setConfirmation(result.confirmation);
    });
  }

  return <PanelPane divided>
    <Stack>
      <Label>Moderation</Label>
      {/* A caller without `room:manage` gets the sentence and no chooser. With
          the chooser, the sentence would be said twice — once as the state and
          again as the picked row — so it is the chooser's job alone. */}
      {!canManage && <span>{moderationSummary(current)}</span>}
      {canManage && <>
        <Choices label="Moderation mode">
          {/* `aria-disabled`, never `disabled`. The button the person clicked is
              the one this dialog must hand focus back to, and it is disabled the
              instant they click it — the preview is a round trip. A real
              `disabled` blurs it, so `showModal()` records nothing to return to
              and Escape or Cancel drops a keyboard user at the top of the
              document. `choose()` already refuses every state this marks, so the
              attribute is the whole guard. K2 rewrote this control as a chooser
              and turned the attribute back into `disabled`, taking the sentence
              that said why with it; gate 12 caught it on both routes out.
              (`2026-09-20`; the same reasoning is why the pre-K2 button carried
              `aria-disabled`.) */}
          {MODERATION_CHOICES.map(choice => <Choice key={choice.mode}
            selected={current === choice.mode}
            title={choice.title}
            hint={choice.hint}
            badge={"badge" in choice ? choice.badge : undefined}
            more={"more" in choice ? <ChoiceMore title={choice.more.title}>
              {choice.more.body.map(line => <p key={line}>{line}</p>)}
            </ChoiceMore> : undefined}
            aria-disabled={loading || saving || undefined}
            aria-haspopup={choice.mode === current ? undefined : "dialog"}
            aria-expanded={target === choice.mode && confirmation !== null}
            onClick={() => choose(choice.mode)} />)}
        </Choices>
        <Overlay ref={dialog} presentation="dialog" open={confirmation !== null} undismissable={saving}
          label="Confirm moderation change" describedBy={descriptionId}
          title={confirmation && target && <Label bright>Switch to {MODERATION_CHOICES.find(c => c.mode === target)?.title}?</Label>}
          closeDisabled={saving}
          onClose={() => { setConfirmation(null); setTarget(null); setError(null); }}>
          {confirmation && target && <>
            <PanelNote id={descriptionId}>{target === "none"
              ? `${confirmation.pendingCount} waiting ${confirmation.pendingCount === 1 ? "question will" : "questions will"} become visible to everyone, including on the projector. New questions will appear immediately.`
              : target === "manual"
              ? "New questions will wait for you. Existing approved, answered, waiting and rejected questions keep their current state."
              : "AI will review new questions first. Existing waiting questions will not be re-judged; you still decide anything the AI holds."}</PanelNote>
            <Cluster>
              <Btn variant="primary" tap disabled={saving} onClick={() => {
                setError(null);
                startSaving(async () => {
                  const result = await attempt(() => updateRoomModeration(code, {
                    moderation: target, pendingToken: confirmation.pendingToken,
                  }));
                  if ("error" in result) {
                    setError(result.error);
                    if ("confirmation" in result && result.confirmation) {
                      const refreshed = result.confirmation;
                      setConfirmation(value => value ? refreshed : null);
                    }
                  } else dialog.current?.close();
                });
              }}>{saving ? "Saving…" : `Use ${moderationVerb(target)}`}</Btn>
              <Btn variant="ghost" tap disabled={saving} data-overlay-autofocus onClick={() => dialog.current?.close()}>Cancel</Btn>
            </Cluster>
            {error && <FieldError>{error}</FieldError>}
          </>}
        </Overlay>
        {loading && !confirmation && <span role="status">Loading…</span>}
        {error && !confirmation && <FieldError>{error}</FieldError>}
      </>}
    </Stack>
  </PanelPane>;
}
