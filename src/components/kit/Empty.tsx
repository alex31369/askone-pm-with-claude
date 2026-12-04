import type { ReactNode } from "react";

/** `.empty` — an invitation, with the shape of what will fill it. Every empty
 *  state ends in the action that fills it. */
export function Empty({
  center,
  middle,
  children,
}: {
  center?: boolean;
  /** Centred on both axes — the one screen with nothing around it, sign-in. */
  middle?: boolean;
  children: ReactNode;
}) {
  const cls = ["empty", center && "empty--center", middle && "empty--middle"]
    .filter(Boolean)
    .join(" ");
  return <div className={cls}>{children}</div>;
}

export function EmptyTitle({ small, children }: { small?: boolean; children: ReactNode }) {
  return (
    <h2 className={small ? "empty__title empty__title--sm" : "empty__title"}>{children}</h2>
  );
}

export function EmptyBody({ small, children }: { small?: boolean; children: ReactNode }) {
  return <p className={small ? "empty__body empty__body--sm" : "empty__body"}>{children}</p>;
}

export function EmptyFine({ children }: { children: ReactNode }) {
  return <p className="empty__fine">{children}</p>;
}
