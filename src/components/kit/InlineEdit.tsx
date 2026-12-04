"use client";

import { useEffect, useRef, useState, useTransition, type ChangeEvent } from "react";
import { Pencil } from "lucide-react";
import { Btn, Cluster, Label, MonoAction } from "./primitives";
import { FieldError, FieldInput, FieldLine } from "./RoomShell";
import { Icon } from "./Icon";

/** The description's house pattern: a pencil opens a field in place, and
 * Save/Cancel return to the value. Callers own validation and persistence. */
export function InlineEdit({ label, inputLabel, editLabel, value, empty, canEdit, multiline = false,
  maxLength, placeholder, onSave }: {
  label: string;
  inputLabel: string;
  editLabel: string;
  value: string;
  empty?: string;
  canEdit: boolean;
  multiline?: boolean;
  maxLength: number;
  placeholder?: string;
  /** Null means saved; an error leaves the draft open for correction/retry. */
  onSave: (draft: string) => Promise<string | null>;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(value);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const trigger = useRef<HTMLButtonElement>(null);
  const restoreFocus = useRef(false);
  useEffect(() => {
    if (!editing && restoreFocus.current) {
      trigger.current?.focus();
      restoreFocus.current = false;
    }
  }, [editing]);

  function close() {
    restoreFocus.current = true;
    setEditing(false);
    setError(null);
  }

  const input = { value: draft, maxLength, placeholder, "aria-label": inputLabel,
    disabled: pending, autoFocus: true,
    onChange: (event: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setDraft(event.target.value) };

  // No role/name on the wrapper: the field carries the accessible name and the
  // form carries "Edit <field>". A named group here was a third announcement of
  // the same control, and its name ("… detail") existed only to give a test a
  // selector — which is what the data attribute is for.
  /* The trigger sits with the label, not after the value. It used to live in a
     flex row beside the text, which took `flex: 1` — so a two-character answer
     still spanned the card and stranded the pencil at the far edge, a full
     card's width from the words it edits. A control's position must not be a
     function of how much the person happened to type. */
  const trigger_ = canEdit && <MonoAction ref={trigger} icon type="button" aria-label={editLabel} title={editLabel} onClick={() => {
    setDraft(value);
    setError(null);
    setEditing(true);
  }}><Icon glyph={Pencil} size={14} /></MonoAction>;

  return <div className="inline-edit" data-inline-edit={inputLabel}>
    <div className="inline-edit__head">
      <Label>{label}</Label>
      {!editing && trigger_}
    </div>
    {editing && canEdit ? <form className="inline-edit__form" aria-label={`Edit ${inputLabel.toLowerCase()}`} onSubmit={event => {
      event.preventDefault();
      setError(null);
      start(async () => {
        const failure = await onSave(draft);
        if (failure) setError(failure);
        else close();
      });
    }}>
      {multiline ? <FieldInput {...input} rows={3} /> : <FieldLine {...input} />}
      <Cluster>
        <Btn variant="primary" size="sm" tap type="submit" disabled={pending}>{pending ? "Saving…" : "Save"}</Btn>
        <Btn variant="ghost" size="sm" tap type="button" onClick={close} disabled={pending}>Cancel</Btn>
        {error && <FieldError>{error}</FieldError>}
      </Cluster>
    </form> : <p className={value ? "inline-edit__text" : "inline-edit__empty"}>{value || empty}</p>}
  </div>;
}
