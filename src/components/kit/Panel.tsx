import type { ReactNode, Ref } from "react";
import { ChevronRight } from "lucide-react";
import { Icon } from "./Icon";

/** `.panel` — any surface that holds content. */
export function Panel({ flat, labelledBy, children }: { flat?: boolean; labelledBy?: string; children: ReactNode }) {
  return <section className={flat ? "panel panel--flat" : "panel"} aria-labelledby={labelledBy}>{children}</section>;
}

export function PanelHead({ lit, children }: { lit?: boolean; children: ReactNode }) {
  return <div className={lit ? "panel__head panel__head--lit" : "panel__head"}>{children}</div>;
}

export function PanelTitle({ id, children }: { id?: string; children: ReactNode }) {
  return <h2 className="panel__title" id={id}>{children}</h2>;
}

export function PanelCount({ children }: { children: ReactNode }) {
  return <span className="panel__count">{children}</span>;
}

/** Native disclosure keeps rare settings keyboard reachable without occupying
 * the live console. Read-only callers see no promise of editing. */
export function PanelDisclosure({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return <details className="panel panel--disclosure">
    <summary className="panel__summary"><Icon glyph={ChevronRight} /><h2 className="panel__title">{title}</h2>
      {hint && <span className="panel__note">{hint}</span>}</summary>
    {children}
  </details>;
}

export function PanelSubtitle({ children }: { children: ReactNode }) {
  return <h3 className="panel__subtitle">{children}</h3>;
}

export function PanelNote({ id, children }: { id?: string; children: ReactNode }) {
  return <p className="panel__note" id={id}>{children}</p>;
}

/** `.panel__vendor` — the row a vendor draws its own control into (Google's
 *  Sign in with Google button). The vendor fills it; React renders no
 *  children here, so nothing it adds is ever reconciled away. */
export function PanelVendor({ ref, busy }: { ref?: Ref<HTMLDivElement>; busy?: boolean }) {
  return <div ref={ref} className="panel__vendor" aria-busy={busy || undefined} />;
}

/** `.panel__split` — two panes and the hairline between them. */
export function PanelSplit({ left, right, balanced, live }: { left: ReactNode; right: ReactNode; balanced?: boolean; live?: boolean }) {
  return (
    <div className={["panel__split", balanced && "panel__split--balanced", live && "panel__split--live"].filter(Boolean).join(" ")}>
      {left}
      <div className="panel__rule" />
      {right}
    </div>
  );
}

export function PanelPane({ className, divided, children }: { className?: string; divided?: boolean; children: ReactNode }) {
  return <div className={["panel__pane", divided && "panel__pane--divided", className].filter(Boolean).join(" ")}>{children}</div>;
}

/** Settings labels and values share one surface and stack at phone width. */
export function PanelRows({ rows }: { rows: { label: string; value: ReactNode }[] }) {
  return <dl className="panel__rows">{rows.map(row => <div className="panel__rows-item" key={row.label}>
    <dt className="label">{row.label}</dt><dd>{row.value}</dd>
  </div>)}</dl>;
}
