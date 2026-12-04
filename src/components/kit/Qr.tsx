import type { ReactNode } from "react";
import type { JoinCode } from "@/lib/qr";

/** `.qr` — the join link, for a camera in the back row.
 *
 *  Drawn in React from the module path the server computed: no generated
 *  markup is ever injected into the page. The two colours are pinned tokens,
 *  so the code stays dark-on-light regardless of surrounding colours: an
 *  inverted code is legal and some scanners still refuse it. */
export function Qr({
  code,
  large,
  children,
}: {
  code: JoinCode;
  large?: boolean;
  children?: ReactNode;
}) {
  return (
    <div className={large ? "qr qr--lg" : "qr"}>
      <div className="qr__code">
        <svg
          viewBox={`${-code.quiet} ${-code.quiet} ${code.size + code.quiet * 2} ${code.size + code.quiet * 2}`}
          role="img"
          /* What the code *is*, not what scanning it earns: this same drawing
             sits on an open room, a prepared one and a closed one, and only
             the first of those admits anybody. The caption above it carries
             the offer and can change with the room; the accessible name is the
             one a screen reader gets *instead of* the caption, so it must hold
             in every state. (`2026-09-17`, with the projector's closed-room
             caption.) */
          aria-label={`QR code for ${code.url}`}
        >
          <rect
            x={-code.quiet}
            y={-code.quiet}
            width={code.size + code.quiet * 2}
            height={code.size + code.quiet * 2}
            fill="var(--qr-paper)"
          />
          <path d={code.path} fill="var(--qr-ink)" />
        </svg>
      </div>
      {children}
    </div>
  );
}

export function QrActions({ children }: { children: ReactNode }) {
  return <div className="qr__actions">{children}</div>;
}

export function QrUrl({ children }: { children: ReactNode }) {
  return <span className="qr__url">{children}</span>;
}
