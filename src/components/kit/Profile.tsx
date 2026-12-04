"use client";
import { useId, type ReactNode } from "react";

/** `.profile-page` — a page we add to Clerk's organization profile. Clerk mounts
 *  a custom page with no title of its own, so the page brings one, level with
 *  the modal's close button as Clerk's built-in pages are (owner, 2026-11-17). */
export function ProfilePage({ title, intro, children }: { title: string; intro?: ReactNode; children: ReactNode }) {
  return <div className="profile-page"><h1 className="profile-page__title">{title}</h1>
    {intro && <div className="profile-page__intro">{intro}</div>}{children}</div>;
}

/** `.profile-section` — Clerk's built-in section: a hairline above, the label
 *  beside the content, stacked where Clerk stacks its own (992px and below). `wide` keeps the
 *  label above at every width, for content that needs the full row (a table).
 *  `aside` sits at the end of the label's line. */
export function ProfileSection({ label, wide, aside, children }: { label: ReactNode; wide?: boolean; aside?: ReactNode; children: ReactNode }) {
  const id = useId();
  return <section className={wide ? "profile-section profile-section--wide" : "profile-section"} aria-labelledby={id}>
    <div className="profile-section__head"><h2 className="profile-section__label" id={id}>{label}</h2>{aside}</div>
    <div className="profile-section__body">{children}</div>
  </section>;
}
