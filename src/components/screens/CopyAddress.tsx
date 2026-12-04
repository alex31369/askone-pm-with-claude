"use client";

import { useRef, useState } from "react";
import { FieldLine, PanelNote } from "@/components/kit";
import { SELECTED_TO_COPY } from "@/lib/zoom-policy";
import { CopyLink } from "./CopyLink";

/** A link shown as itself, with the console's copy control beside it — every
 *  link the meeting panel hands out: the join link, the projector, the admin
 *  and keep links (owner, `2026-10-06`). Not an anchor: Zoom's app webview
 *  opens nothing (L2), so a link there is a dead control.
 *
 *  A short address is text, scheme dropped as people type it. A one-time link
 *  (`field`) is too long for one line and nobody types it, so it sits whole in
 *  a read-only field that scrolls. Where the frame refuses the clipboard, the
 *  address is selected instead and the panel says to press Ctrl+C, so the
 *  control never silently does nothing. `design/kit.css` § 26. */
export function CopyAddress({ url, label, field = false }: {
  url: string;
  /** What the link is, as a name: "Join link", "Admin link". Names the copy
   *  control ("Copy join link") and, in a field, the field itself. */
  label: string;
  field?: boolean;
}) {
  const text = useRef<HTMLSpanElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [selected, setSelected] = useState(false);
  function select() {
    if (field) { input.current?.focus(); input.current?.select(); }
    else {
      const node = text.current;
      const selection = window.getSelection();
      if (!node || !selection) return;
      const range = document.createRange();
      range.selectNodeContents(node);
      selection.removeAllRanges();
      selection.addRange(range);
    }
    setSelected(true);
  }
  return <>
    <div className="copy-link" role={field ? undefined : "group"} aria-label={field ? undefined : label}>
      {field
        ? <FieldLine ref={input} readOnly value={url} aria-label={label} onFocus={event => event.currentTarget.select()} />
        : <span className="address" ref={text}>{url.replace(/^https?:\/\//, "")}</span>}
      <CopyLink url={url} label={label} onRefused={select} />
    </div>
    {selected && <PanelNote>{SELECTED_TO_COPY}</PanelNote>}
  </>;
}
