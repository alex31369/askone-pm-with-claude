import type { Metadata } from "next";

/* The share-card fields that are true of every page, declared once on the root
 * layout and nowhere else.
 *
 * The shape of this file is dictated by a rule of Next's that costs a card
 * rather than raising an error. Metadata merges **shallowly**, so a page that
 * declares `openGraph` at all *replaces the layout's whole object* — Next's own
 * documentation spells it out with an example whose output is a lone `og:title`
 * beside the note "the absence of `openGraph.description`"
 * (`node_modules/next/dist/docs/01-app/03-api-reference/04-functions/generate-metadata.md`).
 *
 * What makes it worth a file is the part the documentation does not say out
 * loud: the object a page replaces is the **resolved** one, and a file-based
 * `opengraph-image` has already been merged into it. So a page that declares
 * `openGraph` to set a title silently discards its own picture. Measured on
 * `2026-09-18`: an earlier version of this file exported a builder that each
 * page called, every page got the title it asked for, and `/pricing`, `/terms`
 * and `/privacy` served **no `og:image` at all** while `/` — the one page with
 * the image file in its own segment — kept hers. Three of four public links
 * would have unfurled as bare text, and the only reason this is a paragraph
 * rather than a shipped defect is that the test asserting it was written first.
 *
 * Hence: **no page declares `openGraph` or `twitter`.** A page states its own
 * `title` and `description` at the top level, which Next falls back to when the
 * inherited `openGraph` carries no title of its own, and the file-based image
 * for that segment is left alone to apply. The fields below are the ones that
 * cannot be derived that way. A unit guard refuses either key anywhere under
 * `src/app`, because this is a way of writing a page rather than a bug in one,
 * and the cheapest place to refuse it is where it would be written. */

export const SITE_NAME = "AskOne";

export const TAGLINE = "Live Q&A for talks, webinars and cohort sessions.";

/** One headline for the landing and the file-based share card. */
export const LANDING_HEADLINE = "Moderation is free — and it does not have to be you.";

/** The homepage's `<title>`. It names the category, because the results page
 *  for "live Q&A" is all product homepages and the title is the cheapest place
 *  to say what AskOne competes as; the headline alone named none. */
export const HOME_TITLE = `${SITE_NAME} — Live Q&A and surveys with free AI moderation`;

export const PITCH =
  `${LANDING_HEADLINE} Live Q&A and surveys with no audience account. ` +
  "Choose no review, human review or AI screening, on every plan within fair use.";

/** Spread onto the root layout's metadata. Deliberately carries no `title`,
 *  `description`, `images` or `url`: each page owns those, and `og:url` in
 *  particular would otherwise be inherited, leaving every page in the app
 *  claiming to be the site root. Each page states its address through
 *  `alternates.canonical` instead, which is the tag that decides it. */
export const SHARE: Pick<Metadata, "openGraph" | "twitter"> = {
  openGraph: { type: "website", siteName: SITE_NAME, locale: "en" },
  twitter: { card: "summary_large_image" },
};
