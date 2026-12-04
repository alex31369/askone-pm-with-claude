import Link from "next/link";
import type { ComponentProps, CSSProperties, ReactNode } from "react";
import { Foot } from "./Foot";
import { RoomBrand } from "./RoomBrand";

/* The small primitives of `design/kit.css`, one component per block. Each keeps
   the kit's class name; screens compose components, never class strings. */

/** `.screen` — the root of any screen: paints the ground, sets the focus ring. */
/** `measure` gives a screen the participant reading width without the
 *  participant's offer footer: a host panel opened in a desktop browser
 *  would otherwise stretch across the window (L3). */
export function Screen({ children, participant = false, projector = false, compact = false, measure = false, logoKey, demo = false, meeting = false }: { children: ReactNode; participant?: boolean; projector?: boolean; compact?: boolean; measure?: boolean; logoKey?: string | null; demo?: boolean; meeting?: boolean }) {
  // The wall omits legal navigation; compact embeds put Privacy/Terms in their
  // meeting toolbar. Ordinary participants keep the shared footer. The two brand
  // slots are still two, not one, and they still never both render — but only
  // the footer is this component's. The paid letterhead moved into `RoomHead`
  // on `2026-09-21` so it shares the room panel's surface and gutter; `logoKey`
  // stays here because `RoomBrand` refuses the branded case and so still needs
  // to know (owner decisions `2026-09-20` and `2026-09-21`).
  //
  // `demo` identifies the open demo view, and `RoomBrand` decides what follows:
  // an invitation, its reset disclosure, and a click tagged as the demo rather
  // than as an ordinary room. It is named for the subject and not
  // for either effect, because there is one fact here and two consequences: a
  // name like `offerHook` would describe the half you can see and quietly drop
  // the half you measure. It is a prop rather than something
  // this component works out, because `Screen` has no idea which room it wraps.
  //
  // `meeting` says the screen is inside a meeting app's panel, which cannot
  // open the offer's new tab, so `RoomBrand` gives the address as text. It is
  // not `compact`: that is a layout, and the next compact screen need not be
  // in a meeting (rename rather than widen).
  const content = <>{children}{participant && <RoomBrand logoKey={logoKey} demo={demo} meeting={meeting} />}{!projector && !compact && <Foot />}</>;
  return <div className={compact ? "screen screen--embed" : "screen"}>{participant || measure ? <div className="screen__content">{content}</div> : content}</div>;
}

/** `.stack` / `.cluster` / `.push` — the only layout helpers. */
export function Stack({ gap, children }: { gap?: string; children: ReactNode }) {
  return (
    <div className="stack" style={gap ? ({ "--gap": gap } as CSSProperties) : undefined}>
      {children}
    </div>
  );
}

export function Cluster({
  gap,
  push,
  as: As = "div",
  label,
  className,
  children,
}: {
  gap?: string;
  push?: boolean;
  as?: "div" | "span";
  label?: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <As
      role={label ? "group" : undefined}
      aria-label={label}
      className={["cluster", push && "push", className].filter(Boolean).join(" ")}
      style={gap ? ({ "--gap": gap } as CSSProperties) : undefined}
    >
      {children}
    </As>
  );
}

/** `.label` — the mono micro-caption above every number and field. */
export function Label({ bright, children }: { bright?: boolean; children?: ReactNode }) {
  return <span className={bright ? "label label--bright" : "label"}>{children}</span>;
}

/** `.lamp` — one dot, one state. Live pulses; nothing else does. */
export function Lamp({ state = "off" }: { state?: "off" | "live" | "good" }) {
  const mod = state === "off" ? "" : ` lamp--${state}`;
  return <span className={`lamp${mod}`} />;
}

/** `.chip` — a state a participant can see, never a decoration. */
export function Chip({
  tone,
  children,
}: {
  tone?: "live" | "answered";
  children: ReactNode;
}) {
  return <span className={tone ? `chip chip--${tone}` : "chip"}>{children}</span>;
}

/** `.onair` — the inline marker in a panel head. */
export function OnAir({ children }: { children: ReactNode }) {
  return (
    <span className="onair">
      <Lamp state="live" />
      {children}
    </span>
  );
}

type BtnProps = ComponentProps<"button"> & {
  /** `danger` is ghost's destructive twin (`design/README.md`, button tiers). */
  variant?: "primary" | "ghost" | "quiet" | "danger";
  size?: "sm";
  tap?: boolean;
  /** Render the button as a link. Same shape, same target size. */
  href?: string;
  /** Only with `href` — the projector opens on the screen at the front of the
   *  room, which is usually a second window. */
  target?: string;
  rel?: string;
};

/** `.btn` — every push control. */
export function Btn({ variant, size, tap, className, href, target, rel, ...rest }: BtnProps) {
  const cls = [
    "btn",
    variant && `btn--${variant}`,
    size && `btn--${size}`,
    tap && "btn--tap",
    className,
  ]
    .filter(Boolean)
    .join(" ");
  if (href) {
    return (
      <Link
        {...(rest as Omit<ComponentProps<typeof Link>, "href">)}
        href={href}
        target={target}
        rel={rel}
        className={cls}
      />
    );
  }
  return <button className={cls} {...rest} />;
}

/** `.mono-action` — a text control belonging to the machine value beside it.
 *  With `download` it is an anchor: the browser saves the file itself, so a
 *  QR image needs no script and no round trip. */
export function MonoAction({
  className,
  download,
  href,
  icon,
  btn,
  danger,
  done,
  ...rest
}: ComponentProps<"button"> & {
  download?: string;
  href?: string;
  /** A 44px square holding an icon and **nothing else** — any visible label
   *  overflows it. Use `btn` when the control has a word on it. */
  icon?: boolean;
  /** A bordered action that sizes to its label and keeps the 44px height. */
  btn?: boolean;
  /** Destructive: it says so on hover, and `.qrow__actions` pushes it away
   *  from the controls a moderator uses all session. */
  danger?: boolean;
  done?: boolean;
}) {
  const cls = [
    "mono-action",
    icon && "mono-action--icon",
    btn && "mono-action--btn",
    danger && "mono-action--danger",
    done && "is-done",
    className,
  ]
    .filter(Boolean)
    .join(" ");
  if (href) {
    return (
      <a
        className={cls}
        href={href}
        download={download}
        {...(rest as unknown as ComponentProps<"a">)}
      />
    );
  }
  return <button className={cls} {...rest} />;
}
