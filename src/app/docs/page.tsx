import type { Metadata } from "next";
import Link from "next/link";
import { Prose, ProseMeta } from "@/components/kit";
import { DocsSupport } from "@/components/DocsGuide";
import { DOCS_GUIDES, DOCS_INDEX, DOCS_INTEGRATIONS } from "@/lib/docs";
import { MARKETPLACE_LISTINGS } from "@/lib/marketplace";

/** The index lists every guide, so it changes whenever one is added. */
const INDEX_UPDATED = "9 November 2026";

export const metadata: Metadata = {
  title: DOCS_INDEX.title,
  alternates: { canonical: DOCS_INDEX.href },
  description: DOCS_INDEX.summary,
};

/** The documentation home, also reached at `/documentation` (a permanent
 *  redirect in `next.config.ts`). Every link below comes from `src/lib/docs.ts`,
 *  the same list the guides take their titles from and the sitemap reads. */
export default function DocsIndexPage() {
  return (
    <>
      <Prose>
        <h1>{DOCS_INDEX.title}</h1>
        <ProseMeta>Last updated {INDEX_UPDATED}</ProseMeta>

        <p>
          AskOne is live audience Q&amp;A and polling for talks, webinars, classes and meetings. Your
          audience joins from a link or QR code on their phones, with no account and no app, asks
          questions, upvotes the ones they want answered and answers your surveys.
        </p>

        <h2>Guides</h2>
        <ul>
          {DOCS_GUIDES.map(guide => (
            <li key={guide.href}>
              <Link href={guide.href}>{guide.title}</Link> &mdash; {guide.summary}
            </li>
          ))}
        </ul>

        <h2>Integrations</h2>
        <ul>
          {DOCS_INTEGRATIONS.map(item => (
            <li key={item.href}>
              <Link href={item.href}>{item.title}</Link> &mdash; {item.summary}
            </li>
          ))}
        </ul>
        <p>
          Install AskOne in your meetings from the{" "}
          <a href={MARKETPLACE_LISTINGS.zoom.url}>{MARKETPLACE_LISTINGS.zoom.marketplace}</a> for Zoom, or the{" "}
          <a href={MARKETPLACE_LISTINGS.meet.url}>{MARKETPLACE_LISTINGS.meet.marketplace}</a> for Google Meet.
          Add AskOne to ChatGPT from the{" "}
          <a href={MARKETPLACE_LISTINGS.chatgpt.url}>{MARKETPLACE_LISTINGS.chatgpt.marketplace}</a>.
        </p>

        <DocsSupport />
      </Prose>
    </>
  );
}
