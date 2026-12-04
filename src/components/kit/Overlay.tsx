"use client";

import { useEffect, useImperativeHandle, useRef, type ReactNode, type Ref } from "react";
import { X } from "lucide-react";
import { Icon } from "./Icon";
import { MonoAction } from "./primitives";

export type OverlayHandle = { close: () => void };

/** Focus left an open dialog. Put it back only when the control that last
 *  held it inside the dialog is gone (a preview swapped the dialog's
 *  children), was disabled under it (a confirmation's button while its write
 *  is in flight: the browser drops focus to the page and nothing hands it back
 *  when a refusal leaves the dialog open, review round 3 gate, `2026-11-08`),
 *  or nothing inside ever held it. Focus that fell to the page because the
 *  person clicked text, or tapped a button Safari does not focus, stays where
 *  they left it: the console refreshes every five seconds, and a restore on
 *  every render pulled the New room form back to Name mid-choice (review
 *  round 2, `2026-11-07`). */
export function focusWasLost(last: { isConnected: boolean; matches(selector: string): boolean } | null) {
  return last === null || !last.isConnected || last.matches(":disabled");
}
type OverlayProps = {
  id?: string;
  label: string;
  describedBy?: string;
  wide?: boolean;
  children: ReactNode;
  ref?: Ref<OverlayHandle>;
} & ({
  presentation: "dialog";
  open: boolean;
  /** Refuse every dismissal the person can reach — backdrop and Escape — and
   *  leave the dialog's own buttons as the way out. Two kinds of dialog need
   *  it, for the same reason: what a reflex would destroy cannot be recovered.
   *  A Server Action already in flight cannot be recalled, so light-dismissing
   *  a confirmation hides a write that still lands. And a secret a server shows
   *  exactly once is gone the moment the dialog holding it closes. Neither is a
   *  decision the person made, and in both the screen has just told them what
   *  the buttons do. (`busy` until `2026-09-20`, when the API token dialog
   *  needed the same behaviour for the second reason.) */
  undismissable?: boolean;
  /** The dialog's title, in its head beside the close button. */
  title: ReactNode;
  /** Every dialog has a close button in its head (the design method, `2026-11-03`;
   *  design review `2026-11-06`), not only a Cancel in its footer. It is
   *  disabled while a Server Action is in flight, for the reason
   *  `undismissable` gives. */
  closeDisabled?: boolean;
  /** Asked before the head's close button closes the dialog; `false` keeps it
   *  open. A secret shown once uses it to warn on the first press. */
  onCloseRequest?: () => boolean;
  onClose: () => void;
} | {
  presentation: "popover";
  onOpenChange: (open: boolean) => void;
});

/** One top-layer primitive. The effect sets the native autofocus attribute
 * and synchronizes showModal/close; focus, Escape and modal inertness belong to
 * the browser. Popovers are opened by their native popoverTarget button and
 * CSS positions them against that implicit anchor, including edge flips. */
export function Overlay(props: OverlayProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const popover = useRef<HTMLDivElement>(null);
  const lastFocus = useRef<HTMLElement | null>(null);
  const modalOpen = props.presentation === "dialog" && props.open;

  useImperativeHandle(props.ref, () => ({
    close() {
      if (dialog.current?.open) dialog.current.close();
      if (popover.current?.matches(":popover-open")) popover.current.hidePopover();
    },
  }), []);

  /* An Escape pressed at our modal dialog is ours, and stops there. That is not
   * automatic once something else owns a layer above it: `showModal()` puts us
   * in the top layer but the DOM tree does not move, so the keydown still runs
   * every ancestor's handlers. `ApiTokens` renders inside Clerk's
   * organization-profile modal, so the key reaches Clerk's own listener and
   * closes *that* modal, unmounting the subtree and our dialog with it.
   * Measured `2026-09-20`: one Escape on the token dialog left the browser on
   * `/rooms` with the secret the server shows exactly once unrecoverable, and
   * revoke-and-mint-again the only way back. `onCancel` cannot help; by the time
   * it runs the event has already been seen higher up. So the claim is taken at
   * the earliest point the platform offers — window, capture phase, ahead of any
   * listener a vendor registers on `document` — and it *stops* the event rather
   * than marking it.
   *
   * `preventDefault` is the half that varies, because the two dialogs want
   * opposite things from the platform. An undismissable one refuses the close
   * request outright: what a reflex would destroy cannot be recovered. A plain
   * one — the revoke confirmation — should still close on Escape, which is the
   * platform's own behaviour and needs default intact; all it wanted was for
   * Clerk not to hear the key as well, and take the whole modal down behind a
   * cancelled decision. One listener, one rule, and the exception named. */
  const claiming = modalOpen && props.presentation === "dialog";
  const refusing = claiming && props.undismissable === true;
  useEffect(() => {
    if (!claiming) return;
    const refuse = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      if (refusing) event.preventDefault();
      event.stopImmediatePropagation();
    };
    window.addEventListener("keydown", refuse, true);
    return () => window.removeEventListener("keydown", refuse, true);
  }, [claiming, refusing]);

  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    if (modalOpen && !element.open) {
      // React's autoFocus prop calls focus() on mount instead of emitting the
      // native attribute. A closed dialog cannot receive that focus. Declare
      // the platform's target before showModal runs its own focusing steps.
      element.querySelector<HTMLElement>("[data-overlay-autofocus]")?.setAttribute("autofocus", "");
      element.showModal();
    }
    else if (!modalOpen && element.open) { element.close(); lastFocus.current = null; }
    // showModal focuses once. When the preview resolves, React swaps the
    // dialog's children, the focused control unmounts and focus falls to
    // <body> — inside an open modal, with nothing to put it back. Restoring it
    // only when focus has escaped leaves a reader's own choice untouched.
    else if (modalOpen && element.open && !element.contains(document.activeElement) && focusWasLost(lastFocus.current)) {
      element.querySelector<HTMLElement>("[data-overlay-autofocus]")?.focus({ preventScroll: true });
      // A target disabled while a write is in flight takes no focus. Forget
      // the old control, so the render after the write settles tries again
      // instead of finding it usable and leaving focus on the page.
      if (!element.contains(document.activeElement)) lastFocus.current = null;
    }
  });

  if (props.presentation === "dialog") {
    // `closedby` stops the backdrop; preventing `cancel` stops Escape without
    // depending on the attribute being supported. The imperative close() stays
    // unconditional on purpose: the success path calls it from inside the
    // transition, while `undismissable` is still true, and a close() that
    // refused then would leave the dialog open forever on the happy path.
    return <dialog ref={dialog} id={props.id} className={props.wide ? "overlay overlay--dialog overlay--wide" : "overlay overlay--dialog"}
      aria-label={props.label} aria-describedby={props.describedBy}
      closedby={props.undismissable ? "none" : "any"}
      onFocus={event => { lastFocus.current = event.target as HTMLElement; }}
      onCancel={event => { if (props.undismissable) event.preventDefault(); }} onClose={props.onClose}>
      <div className="overlay__head">
        <div className="overlay__title">{props.title}</div>
        <MonoAction type="button" icon className="overlay__close" aria-label="Close dialog" disabled={props.closeDisabled}
          onClick={() => {
            if (props.onCloseRequest && !props.onCloseRequest()) return;
            dialog.current?.close();
          }}>
          <Icon glyph={X} size={16} />
        </MonoAction>
      </div>
      {props.children}
    </dialog>;
  }

  // Ordinary buttons and links, like RoomShell's view links: there is no
  // menu/menuitem role and therefore no unimplemented arrow-key contract.
  return <div ref={popover} id={props.id} popover="auto" className="overlay overlay--popover"
    role="group" aria-label={props.label}
    onToggle={event => props.onOpenChange(event.newState === "open")}>
    {props.children}
  </div>;
}
