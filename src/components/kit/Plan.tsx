import type { ReactNode } from "react";

/** `.plan` — a tier: what it costs, what it lifts, and one way in.
 *
 *  A presentational kit primitive. Public pricing uses Clerk's organization
 *  table, which also renders for signed-out visitors; prices are not copied
 *  into these cards. */
export function Plans({ children }: { children: ReactNode }) {
  return <div className="plans">{children}</div>;
}

export function Plan({
  name,
  price,
  per,
  lit,
  children,
  foot,
}: {
  name: string;
  price: string;
  /** What the price is per — "forever" reads as a term too. */
  per?: string;
  /** The tier being recommended. Only one on a page. */
  lit?: boolean;
  children: ReactNode;
  foot?: ReactNode;
}) {
  return (
    <article className={lit ? "plan plan--lit" : "plan"}>
      <h3 className="plan__name">{name}</h3>
      <p className="plan__price">
        {price} {per && <small>{per}</small>}
      </p>
      <div className="plan__list">{children}</div>
      {foot && <div className="plan__foot">{foot}</div>}
    </article>
  );
}

export function PlanItem({ icon, children }: { icon: ReactNode; children: ReactNode }) {
  return (
    <div className="plan__item">
      {icon}
      <span>{children}</span>
    </div>
  );
}
