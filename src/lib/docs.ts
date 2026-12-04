/* The documentation section's table of contents, in one place, because four
   surfaces have to agree on it: the index at `/docs`, each guide's own
   metadata, `sitemap.ts`, and the tests that pin all three. A guide listed
   here with a title its page does not carry, or a page missing from the
   sitemap, is the drift this module exists to make impossible.

   Plain data with no imports, so the sitemap can read it without pulling a
   page into its bundle. */

export type DocsEntry = {
  href: `/docs/${string}`;
  title: string;
  /** The index's one-line summary and the page's meta description. */
  summary: string;
};

/** Bump when a guide's instructions change, not when a file does (the same
 *  rule as `/docs/zoom`'s `GUIDE_UPDATED`). */
export const DOCS_UPDATED = "6 October 2026";

export const DOCS_INDEX = {
  href: "/docs",
  title: "Documentation",
  summary: "How to run live Q&A and surveys with AskOne: rooms, participants, surveys, moderation, results, data retention and integrations.",
} as const;

/** The product guides, in the order a new host needs them. */
export const DOCS_GUIDES = [
  {
    href: "/docs/open-a-room",
    title: "Open a room",
    summary: "Sign in, create a room, choose its moderation, open it now or save it for later, and how many rooms your plan keeps open.",
  },
  {
    href: "/docs/invite-participants",
    title: "Invite participants",
    summary: "Share the join link, code or QR code, put the projector view on screen, and what joining looks like for an audience with no account.",
  },
  {
    href: "/docs/publish-a-survey",
    title: "Publish a survey",
    summary: "Polls, quizzes, ratings and word clouds: drafting and launching them, sharing results, closing them and taking them off the screens.",
  },
  {
    href: "/docs/moderation",
    title: "Moderation",
    summary: "No moderation, AI moderation or human moderation, changing it mid-session, the moderator's controls, bans, and inviting moderators.",
  },
  {
    href: "/docs/survey-results",
    title: "View survey results",
    summary: "Live counts in the console, results on the audience's phones and the projector, the closed-room Report, and CSV exports.",
  },
  {
    href: "/docs/close-a-room",
    title: "Closing a room and data retention",
    summary: "What closing a room does and does not do, reopening and duplicating it, and how long room data is kept.",
  },
] as const satisfies readonly DocsEntry[];

/** Where AskOne runs besides the browser. `sitemap: false` is deliberate for
 *  the vendor support pages: each is support material for one
 *  integration rather than a page the product wants found (`884213c`, which
 *  wrote `/docs/zoom` for the Zoom listing's guide requirement). Out of the
 *  sitemap is not out of reach: `robots.ts` allows them, which is what a
 *  listing reviewer's crawler needs. `/docs/meet` follows `/docs/zoom`;
 *  `/docs/chatgpt` is the plugin listing's page. Each is pinned by its own
 *  test. */
export const DOCS_INTEGRATIONS = [
  {
    href: "/docs/zoom",
    title: "AskOne for Zoom",
    summary: "Live Q&A inside a Zoom meeting: adding, using and removing the Zoom app.",
    sitemap: false,
  },
  {
    href: "/docs/meet",
    title: "AskOne for Google Meet",
    summary: "Live Q&A inside a Google Meet call: adding, using and removing the Meet add-on.",
    sitemap: false,
  },
  {
    href: "/docs/slides",
    title: "AskOne for Google Slides",
    summary: "Start live Q&A from Google Slides, insert a join slide with a QR code, and keep it updated for your next session.",
    sitemap: false,
  },
  {
    href: "/docs/chatgpt",
    title: "AskOne for ChatGPT",
    summary: "Create a Q&A room or a poll from a ChatGPT conversation: adding, using and removing the plugin.",
    sitemap: false,
  },
  {
    href: "/docs/mcp",
    title: "AskOne MCP server and API",
    summary: "Let an AI agent or your own code create and run rooms, surveys and moderation, and read the results, through the hosted or local MCP server or the REST API.",
    sitemap: true,
  },
] as const satisfies readonly (DocsEntry & { sitemap: boolean })[];

type GuideHref = typeof DOCS_GUIDES[number]["href"] | typeof DOCS_INTEGRATIONS[number]["href"];

/** One entry by its route, for a page's metadata and heading. */
export function docsEntry(href: GuideHref): DocsEntry {
  const entry = [...DOCS_GUIDES, ...DOCS_INTEGRATIONS].find(item => item.href === href);
  if (!entry) throw new Error(`No documentation entry for ${href}`);
  return entry;
}

/** The documentation routes meant to be found: the index, every guide and each
 *  integration page that is not held out of the sitemap on purpose. */
export const DOCS_SITEMAP_PATHS: readonly string[] = [
  DOCS_INDEX.href,
  ...DOCS_GUIDES.map(guide => guide.href),
  ...DOCS_INTEGRATIONS.filter(item => item.sitemap).map(item => item.href),
];
