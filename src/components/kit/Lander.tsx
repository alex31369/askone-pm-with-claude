import Link from "next/link";
import type { CSSProperties, ReactNode } from "react";

/* The blocks the signed-out front door and the legal pages are built from
   (`design/kit.css § 21–24`). They are kit primitives like any other: a
   landing page that invented its own styles would be a second design system
   with no tests and no tokens behind it. */

/** `.lander` — the content column of the front door. */
export function Lander({ children }: { children: ReactNode }) {
  return <div className="lander">{children}</div>;
}

export function LanderNav({ children }: { children: ReactNode }) {
  return <nav className="lander__nav">{children}</nav>;
}

export function LanderMark({ children }: { children: ReactNode }) {
  return <span className="lander__mark">{children}</span>;
}

/** `.lander__link` — a way on in the public bar that is a page, not an action
 *  (owner, `2026-11-08`: "Pricing and Sign in at the top of the landing page
 *  should be links"). The bar's one boxed control is its primary action. */
export function LanderLink({ href, children }: { href: string; children: ReactNode }) {
  return <Link className="lander__link" href={href}>{children}</Link>;
}

export function LanderHero({ children }: { children: ReactNode }) {
  return <section className="lander__hero">{children}</section>;
}

export function LanderTitle({ children }: { children: ReactNode }) {
  return <h1 className="lander__title">{children}</h1>;
}

export function LanderLede({ children }: { children: ReactNode }) {
  return <p className="lander__lede">{children}</p>;
}

export function LanderCta({ children }: { children: ReactNode }) {
  return <div className="lander__cta">{children}</div>;
}

export function LanderFine({ children }: { children: ReactNode }) {
  return <p className="lander__fine">{children}</p>;
}

export function LanderSection({ id, children }: { id?: string; children: ReactNode }) {
  return (
    <section className="lander__section" id={id}>
      {children}
    </section>
  );
}

export function LanderHead({ children }: { children: ReactNode }) {
  return <h2 className="lander__head">{children}</h2>;
}

export function LanderSub({ children }: { children: ReactNode }) {
  return <p className="lander__sub">{children}</p>;
}

/** `.cards` — a row of equal claims. Columns via `--cards`. */
export function Cards({ columns = 3, children }: { columns?: number; children: ReactNode }) {
  return (
    <div className="cards" style={{ "--cards": columns } as CSSProperties}>
      {children}
    </div>
  );
}

export function Card({
  title,
  icon,
  children,
}: {
  title: string;
  icon?: ReactNode;
  children: ReactNode;
}) {
  return (
    <article className="card">
      {icon}
      <h3 className="card__title">{title}</h3>
      <p className="card__body">{children}</p>
    </article>
  );
}

/** `.compare` — the before and the after, which must read as one claim. */
export function Compare({ children }: { children: ReactNode }) {
  return <div className="compare">{children}</div>;
}

export function CompareLine({ label, children }: { label: string; children: ReactNode }) {
  return <div className="compare__line"><span>{label}</span><span>{children}</span></div>;
}

export function CompareColumn({
  after,
  head,
  children,
}: {
  /** The lit column. Only one of the two may be. */
  after?: boolean;
  head: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className={after ? "compare__col compare__col--after" : "compare__col"}>
      <div className="compare__head">{head}</div>
      <div className="compare__list">{children}</div>
    </div>
  );
}

export function CompareItem({ icon, children }: { icon: ReactNode; children: ReactNode }) {
  return (
    <div className="compare__item">
      {icon}
      <span>{children}</span>
    </div>
  );
}

/** `.prose` — the legal pages, and nothing else. */
export function Prose({ children }: { children: ReactNode }) {
  return <main className="prose">{children}</main>;
}

export function ProseMeta({ children }: { children: ReactNode }) {
  return <p className="prose__meta">{children}</p>;
}

export function ProseBox({ children }: { children: ReactNode }) {
  return <div className="prose__box">{children}</div>;
}
