"use client";

import { useEffect, useRef, useState } from "react";
import { Check, Copy } from "lucide-react";
import { Icon, MonoAction } from "@/components/kit";

/** The one control on the host screen that needs the browser: the join link,
 *  copied to the clipboard.
 *
 *  `label` names the link when a screen carries more than one ("Join link",
 *  "Projector link"), so each control has its own name: "Copy join link",
 *  then "Join link copied". Without it the console's "Copy link" stands.
 *
 *  `onRefused` is for a frame that may refuse the clipboard outright — Zoom's
 *  app webview, a meeting side panel — where a button that silently does
 *  nothing is the whole defect; the caller selects the address it shows, so
 *  Ctrl+C works instead (`CopyAddress`). */
export function CopyLink({ url, label, onRefused }: { url: string; label?: string; onRefused?: () => void }) {
  const [copied, setCopied] = useState(false);
  const reset = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      if (reset.current) clearTimeout(reset.current);
    },
    [],
  );

  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
    } catch {
      /* Clipboard refused (no permission, insecure origin) — the link is on
         screen and typable, which is the fallback the design already has. */
      onRefused?.();
      return;
    }
    setCopied(true);
    if (reset.current) clearTimeout(reset.current);
    reset.current = setTimeout(() => setCopied(false), 1500);
  }

  const name = copied ? (label ? `${label} copied` : "Link copied") : (label ? `Copy ${label.toLowerCase()}` : "Copy link");
  return (
    <MonoAction
      icon
      done={copied}
      onClick={copy}
      aria-label={name}
      title={name}
    >
      <Icon glyph={copied ? Check : Copy} size={15} />
      <span className="visually-hidden" aria-live="polite">
        {copied ? name : ""}
      </span>
    </MonoAction>
  );
}
