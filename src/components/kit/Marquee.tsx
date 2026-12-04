import type { ReactNode } from "react";

/** `.marquee` — the join code. The one thing a room full of people must read
 *  off a screen and type correctly the first time. `unlit` when no room is
 *  open: the same cells, no light in them, so the empty state is the shape of
 *  the full one.
 *
 *  `className` takes the block this marquee also is — the pane of a panel
 *  (`panel__pane`) or the ghost of an empty state (`empty__ghost`). */
export function Marquee({
  code,
  unlit,
  ended,
  big,
  className,
  label,
  aside,
  children,
}: {
  code: string;
  unlit?: boolean;
  /** `--ended`: a closed room's code — unlit, as every code is where no room is
   *  open, and still readable, because the address below it ends in it. */
  ended?: boolean;
  /** `--big`: the same cells on a wall rather than a desk. */
  big?: boolean;
  className?: string;
  /** The caption above the cells. */
  label?: ReactNode;
  /** An optional secondary instrument, such as the demo room's QR. */
  aside?: ReactNode;
  /** What sits under them — the join link and its copy action. */
  children?: ReactNode;
}) {
  const cls = ["marquee", (unlit || ended) && "marquee--unlit", ended && "marquee--ended", big && "marquee--big", aside && "marquee--with-aside", className]
    .filter(Boolean)
    .join(" ");
  const cells = <div className="marquee__cells">
    {code.split("").map((c, i) => (
      <span className="marquee__cell" key={i}>
        {c}
      </span>
    ))}
  </div>;
  return (
    <div className={cls}>
      {label}
      {aside ? <div className="marquee__display">{cells}<div className="marquee__aside">{aside}</div></div> : cells}
      {children}
    </div>
  );
}

export function MarqueeFoot({ children }: { children: ReactNode }) {
  return <div className="marquee__foot">{children}</div>;
}

/** `.marquee__url` — the room's address under the cells, in a flex row beside
 *  a sentence. It is the landing's counterpart to `ProjectorUrl`, and it exists
 *  for the same reason: an address is one machine token, and this one ends in
 *  the six characters somebody is about to type. Without it `.screen`'s
 *  `overflow-wrap: anywhere` broke it wherever the row ran out of room —
 *  measured `2026-09-20` on the configured landing at 1280px as
 *  `localhost:3000/r/AS` over `KONE`, the code split across two lines. */
export function MarqueeUrl({ children }: { children: ReactNode }) {
  return <span className="marquee__url">{children}</span>;
}
