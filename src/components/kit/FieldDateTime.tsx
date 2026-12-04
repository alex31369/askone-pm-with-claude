"use client";

import { useId, useRef, type ComponentProps, type ReactNode } from "react";
import { Calendar } from "lucide-react";
import { Icon } from "./Icon";
import { FieldLine } from "./RoomShell";

type PickerInput = Pick<HTMLInputElement, "focus" | "disabled" | "readOnly"> & { showPicker?: () => void };

/** Keep the native editable field available when the browser has no picker
 * API, or refuses to open it. Run in the click itself to retain user activation. */
export function openDateTimePicker(input: PickerInput | null) {
  if (!input || input.disabled || input.readOnly) return;
  input.focus();
  try { input.showPicker?.(); }
  catch { /* Focus already provides the fallback; keyboard editing stays native. */ }
}

/** The Calendar opens the native picker. Leave clicks on the editor itself to
 * the browser so a person can select and edit its date/time segments normally. */
export function FieldDateTime({ label, hint, id, "aria-describedby": describedBy, ...props }: {
  label: string;
  hint: ReactNode;
} & Omit<ComponentProps<"input">, "type" | "className" | "ref">) {
  const generatedId = useId();
  const inputId = id ?? generatedId;
  const hintId = `${inputId}-hint`;
  const input = useRef<HTMLInputElement>(null);
  return <div className="field__group">
    <label className="label" htmlFor={inputId}>{label}</label>
    <div className="field__datetime">
      <FieldLine {...props} ref={input} id={inputId} type="datetime-local" className="field__input field__input--datetime"
        aria-describedby={[describedBy, hintId].filter(Boolean).join(" ")} />
      <button className="field__picker" type="button" aria-label="Choose date and time" aria-controls={inputId}
        disabled={props.disabled || props.readOnly} onClick={() => openDateTimePicker(input.current)}>
        <Icon glyph={Calendar} />
      </button>
    </div>
    <span className="field__hint" id={hintId}>{hint}</span>
  </div>;
}
