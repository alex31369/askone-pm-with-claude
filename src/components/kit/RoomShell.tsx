import type { ComponentProps, ReactNode } from "react";
import Link from "next/link";
import { Lamp } from "./primitives";
import { RoomLogo } from "./RoomBrand";
import { ThemeSwitch } from "@/components/ThemeSwitch";

/** `.roomhead` / `.strip` — the phone's status strip. */
export function RoomHead({ name, live, stats, logoKey, children }: {
  name: string;
  live: boolean;
  stats: { label: string; value: ReactNode }[];
  /** The paying customer's letterhead. It lives *inside* this panel rather
   *  than above it: the logo names whose room this is, so it belongs on the
   *  same surface as the room's name, and sharing the panel is what keeps the
   *  two on one left edge. Outside, it sat at `.screen__content`'s gutter (0)
   *  while the name sat inside `.roomhead`'s 16px, and `padding: 0 0 9px` gave
   *  it no air above at all — on a phone it touched the browser chrome and read
   *  as site furniture. The owner photographed it on a real device and asked;
   *  measured against the two rules, not argued. (`2026-09-21`.) */
  logoKey?: string | null;
  /** What hangs under the strip — the room's QR, when someone asks for it. */
  children?: ReactNode;
}) {
  return (
    <header className="roomhead">
      <RoomLogo logoKey={logoKey} />
      <div className="cluster roomhead__top">
        <Lamp state={live ? "live" : "off"} />
        <div className="roomhead__name">{name}</div>
        <ThemeSwitch />
      </div>
      <div className="strip">
        {stats.map((s) => (
          <span className="strip__stat" key={s.label}>
            {s.label} <b>{s.value}</b>
          </span>
        ))}
      </div>
      {children}
    </header>
  );
}

/** `.tabs` — `aria-selected` is the state; no extra class. */
export function Tabs({ children }: { children: ReactNode }) {
  return (
    <div className="tabs" role="tablist">
      {children}
    </div>
  );
}

export function Tab({ selected, ...rest }: ComponentProps<"button"> & { selected: boolean }) {
  return <button className="tab" role="tab" aria-selected={selected} {...rest} />;
}

/** The segmented variant navigates server views. These are ordinary links,
 * with aria-current rather than tab roles or a client tab keyboard contract. */
export function TabsNavigation({ label, children }: { label: string; children: ReactNode }) {
  return <nav className="tabs tabs--segmented" aria-label={label}>{children}</nav>;
}

export function TabLink({ selected, scroll = false, ...rest }: ComponentProps<typeof Link> & { selected: boolean }) {
  // Switching a server view retains the reader's place in the surrounding page.
  return <Link className="tab" aria-current={selected ? "page" : undefined} scroll={scroll} {...rest} />;
}

/** The same segments for a local choice, with pressed buttons rather than
 * navigation or tab-panel semantics. Each choice is keyboard reachable. */
export function TabsChoice({ label, children }: { label: string; children: ReactNode }) {
  return <div className="tabs tabs--segmented" role="group" aria-label={label}>{children}</div>;
}

export function TabChoice({ selected, ...rest }: ComponentProps<"button"> & { selected: boolean }) {
  return <button type="button" className="tab" aria-pressed={selected} {...rest} />;
}

/** Keeps the public question-view control aligned with the question feed. */
export function RoomViews({ children }: { children: ReactNode }) {
  return <div className="roomviews">{children}</div>;
}

/** `.feed` — the scroll region between a fixed head and a fixed field. */
export function Feed({ children }: { children: ReactNode }) {
  return <div className="feed">{children}</div>;
}

/** `.field` — the ask box. The only text input in Phase 1. */
export function Field({
  input,
  send,
  meta,
  /** `--inline`: the field where it belongs to a page rather than to the foot
   *  of a screen — naming a room before it opens. */
  inline,
  stacked,
  as: As = "div",
  ...rest
}: {
  input: ReactNode;
  send: ReactNode;
  meta?: ReactNode;
  inline?: boolean;
  /** Several labelled inputs, followed by their actions. */
  stacked?: boolean;
  as?: "div" | "form";
} & Omit<ComponentProps<"form">, "children">) {
  // One block, two elements: the ask box is a `div` the phone posts through a
  // Server Action, the inline one is a real `form`.
  const Tag = As as "form";
  return (
    <Tag className={["field", inline && "field--inline", stacked && "field--stacked"].filter(Boolean).join(" ")} {...rest}>
      <div className="field__row">
        {input}
        {send}
      </div>
      {meta && <div className="field__meta">{meta}</div>}
    </Tag>
  );
}

/** A visible label and its input share a column at every width. */
export function FieldGroup({ label, labelId, children, action }: { label: string; labelId?: string; children: ReactNode; action?: ReactNode }) {
  // An action must sit outside the label: clicking Remove must not focus or
  // activate the input. Both remain in the same measured field row.
  if (action) return <div className="field__group field__group--action">
    <label className="field__group"><span className="label" id={labelId}>{label}</span>{children}</label>{action}
  </div>;
  return <label className="field__group"><span className="label" id={labelId}>{label}</span>{children}</label>;
}

export function FieldHint({ id, children }: { id?: string; children: ReactNode }) {
  return <span className="field__hint" id={id}>{children}</span>;
}

export function FieldInput(props: ComponentProps<"textarea">) {
  return <textarea className="field__input" {...props} />;
}

/** The same input, one line — used when the field is taking a display name. */
export function FieldLine(props: ComponentProps<"input">) {
  return <input className="field__input" {...props} />;
}

export function FieldSelect(props: ComponentProps<"select">) {
  return <select className="field__input" {...props} />;
}

export function FieldSend(props: ComponentProps<"button">) {
  return <button className="field__send" {...props} />;
}

/** `.field__error` — a refusal the person has to act on. */
export function FieldError({ children }: { children: ReactNode }) {
  return <span className="field__error">{children}</span>;
}

/** `.field__count` — the characters-left readout at the end of a field's meta
 *  row. It is a component and not a bare `<span>` because the row is a
 *  `space-between` flex and the note beside it is long: at 390px the ask box's
 *  `0/300` was shrinking and **wrapping inside the number**, so the phone read
 *  `0/30` with a lone `0` on the line below — a 300-character limit presented
 *  as thirty, on the most-used surface in the product. Every assertion passed,
 *  because the text node was always `0/300` and only the rendering broke it.
 *  (`2026-09-17`, reading the stage D sweep.) */
export function FieldCount({ full = false, children }: {
  /** At the limit: `300/300` used to sit in the same grey as `0/300`, so the
   *  one moment the readout matters looked like every other (design review
   *  `2026-11-06`). The number still says it; the ink says it too. */
  full?: boolean;
  children: ReactNode;
}) {
  return <span className={full ? "field__count field__count--full" : "field__count"}>{children}</span>;
}

/** `.field__you` — who the room will see this question from. */
export function FieldYou(props: ComponentProps<"button">) {
  return <button className="field__you" {...props} />;
}
