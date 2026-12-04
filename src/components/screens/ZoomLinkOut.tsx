"use client";

import { useState } from "react";
import { Btn, FieldError, PanelNote, Qr, Stack } from "@/components/kit";
import { attempt } from "@/lib/action-call";
import { CopyAddress } from "./CopyAddress";

/** `qr` only where the server drew one: the keep link carries it, for signing
 *  up on a phone; the admin link does not (owner, `2026-10-06`). */
type Issued = { url: string; qr?: { path: string; size: number; quiet: number } };

/** A link that has to leave Zoom: keep, or the admin link for another screen.
 *  Zoom's app webview blocks `window.open` (and `target="_blank"`), so this
 *  never tries to open anything. It shows the link to copy, for a second
 *  screen, and its QR code when it has one, for a phone (L2, owner
 *  `2026-10-01`).
 *
 *  The copy control is the one every link in the panel uses (`CopyAddress`,
 *  owner `2026-10-06`): the clipboard when the frame allows it, otherwise the
 *  field is selected so Ctrl+C works either way. */
export function ZoomLinkOut({ action, label, note, issue, disabled = false, onBusyChange }: {
  action: string;
  /** The link's name: the field's label and the copy control's ("Copy keep link"). */
  label: string;
  note: string;
  issue: () => Promise<Issued | { error: string }>;
  disabled?: boolean;
  onBusyChange?: (busy: boolean) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [link, setLink] = useState<Issued | null>(null);
  async function show() {
    if (busy || disabled) return;
    setBusy(true); onBusyChange?.(true); setError(null);
    const result = await attempt(issue);
    if ("error" in result) setError(result.error);
    else setLink(result);
    setBusy(false); onBusyChange?.(false);
  }
  return <Stack>
    {!link && <Btn variant="ghost" disabled={busy || disabled} onClick={() => void show()}>
      {busy ? "Getting a link…" : action}
    </Btn>}
    {link && <>
      <PanelNote>{note}</PanelNote>
      {/* Keyed by the link, so a new one starts without the old one's
          "Selected" note. */}
      <CopyAddress key={link.url} url={link.url} label={label} field />
      {link.qr && <Qr code={{ ...link.qr, url: link.url, png: "" }} />}
      <Btn variant="ghost" size="sm" disabled={busy || disabled} onClick={() => void show()}>{busy ? "Getting a link…" : "New link"}</Btn>
    </>}
    {error && <div role="status"><FieldError>{error}</FieldError></div>}
  </Stack>;
}
