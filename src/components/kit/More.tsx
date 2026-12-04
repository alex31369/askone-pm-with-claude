"use client";

import { useId, useRef, useState, type ReactNode } from "react";
import { MoreHorizontal } from "lucide-react";
import { Icon } from "./Icon";
import { Overlay, type OverlayHandle } from "./Overlay";
import { Btn, Cluster, Label, MonoAction } from "./primitives";
import { PanelNote } from "./Panel";

export type MoreConfirmation = {
  /** Accessible name for the confirmation dialog. */
  label: string;
  title: ReactNode;
  description?: ReactNode;
  action: ReactNode;
  danger?: boolean;
  /** The caller owns the action's pending state and any error it returns. */
  onConfirm: () => void;
};

export type MoreActions = {
  close: () => void;
  confirm: (confirmation: MoreConfirmation) => void;
};

/** More supplies a native popover trigger and optional modal confirmation.
 * Both surfaces use Overlay; neither takes a row track or escapes via a portal.
 * Screens supply decisions and the permission checked by each server action. */
export function More({ disabled = false, label = "More actions", trigger, children }: {
  disabled?: boolean;
  label?: string;
  /** A labelled menu uses the same native overlay and focus-return contract. */
  trigger?: ReactNode;
  children: ReactNode | ((actions: MoreActions) => ReactNode);
}) {
  const [open, setOpen] = useState(false);
  const [confirmation, setConfirmation] = useState<MoreConfirmation | null>(null);
  const menuId = useId();
  const descriptionId = useId();
  const popover = useRef<OverlayHandle>(null);
  const dialog = useRef<OverlayHandle>(null);
  const close = () => popover.current?.close();

  function confirm(next: MoreConfirmation) {
    // hidePopover restores the More trigger first. showModal then captures
    // that still-visible button, not the item in a now-hidden popover.
    close();
    setConfirmation(next);
  }

  return <>
    {trigger ? <Btn type="button" variant="ghost" size="sm" tap aria-label={label}
      aria-expanded={open} aria-controls={menuId} popoverTarget={menuId}
      aria-disabled={disabled || undefined} onClick={event => { if (disabled) event.preventDefault(); }}>
      {trigger}
    </Btn> : <MonoAction type="button" icon className="more" aria-label={label}
      aria-expanded={open} aria-controls={menuId} popoverTarget={menuId}
      aria-disabled={disabled || undefined} onClick={event => {
        // Keep the native focus-return target focusable during async work.
        if (disabled) event.preventDefault();
      }}>
      <Icon glyph={MoreHorizontal} size={14} />
    </MonoAction>}
    <Overlay ref={popover} presentation="popover" id={menuId} label={label} onOpenChange={setOpen}>
      {typeof children === "function" ? children({ close, confirm }) : children}
    </Overlay>
    <Overlay ref={dialog} presentation="dialog" open={confirmation !== null}
      label={confirmation?.label ?? label} describedBy={confirmation?.description ? descriptionId : undefined}
      title={confirmation && <Label bright>{confirmation.title}</Label>} closeDisabled={disabled}
      onClose={() => setConfirmation(null)}>
      {confirmation && <>
        {confirmation.description && <PanelNote id={descriptionId}>{confirmation.description}</PanelNote>}
        {/* The kit's tiers, as the console's own confirmations use them: a
            destructive confirm is ghost's rose twin, never the amber primary,
            and Cancel is always ghost (design/README.md, button tiers). */}
        <Cluster>
          <Btn type="button" variant={confirmation.danger ? "danger" : "ghost"} size="sm" tap disabled={disabled}
            onClick={() => {
              dialog.current?.close();
              confirmation.onConfirm();
            }}>{confirmation.action}</Btn>
          <Btn type="button" variant="ghost" size="sm" tap data-overlay-autofocus onClick={() => dialog.current?.close()}>Cancel</Btn>
        </Cluster>
      </>}
    </Overlay>
  </>;
}
