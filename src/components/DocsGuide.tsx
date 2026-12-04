import type { ReactNode } from "react";
import Link from "next/link";
import { Prose, ProseMeta } from "@/components/kit";
import { ADDRESS_LINE, COMPANY } from "@/lib/legal";
import { DOCS_INDEX, DOCS_UPDATED, type DocsEntry } from "@/lib/docs";

const CONTACT_EMAIL = process.env.NEXT_PUBLIC_LEGAL_CONTACT_EMAIL || "";

/** The frame every product guide shares: the same `Screen` and `Prose` column
 *  as `/docs/zoom` and `/docs/chatgpt`, the title from the docs registry, a
 *  way back to the index under the date, and the same closing Support section
 *  those pages end with. A guide supplies only its body, which starts at `h2`
 *  so the heading order is right by construction. */
export function DocsGuide({ entry, updated = DOCS_UPDATED, children }: {
  entry: DocsEntry;
  updated?: string;
  children: ReactNode;
}) {
  return (
    <Prose>
        <h1>{entry.title}</h1>
        <ProseMeta>
          Last updated {updated} &middot; <Link href={DOCS_INDEX.href}>All documentation</Link>
        </ProseMeta>
        {children}
        <DocsSupport />
      </Prose>
  );
}

/** The closing section of every guide and of the index. Its postal line is
 *  what "the postal address under Support" points at, on pages that say so. */
export function DocsSupport() {
  return <>
    <h2>Support</h2>
    <p>
      For anything these guides do not answer, see <Link href="/support">Support</Link>: where to
      write, the service status, and the public issue tracker.
    </p>
    <p>
      {COMPANY.name}, {ADDRESS_LINE}
      {CONTACT_EMAIL ? (
        <>
          {" "}
          &mdash; <a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a>
        </>
      ) : null}
      .
    </p>
  </>;
}
