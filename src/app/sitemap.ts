import type { MetadataRoute } from "next";
import { DOCS_SITEMAP_PATHS } from "@/lib/docs";
import { siteUrl } from "@/lib/site-url";

/** The pages that are meant to be found: the four public pages and the
 *  documentation the docs registry lists for the sitemap (`src/lib/docs.ts`,
 *  which holds the two vendor support pages out on purpose). Rooms are
 *  deliberately absent: they are unlisted, and a sitemap is the most efficient
 *  way to un-list something (`src/app/robots.ts`). */
export default function sitemap(): MetadataRoute.Sitemap {
  const site = siteUrl();
  const updated = new Date();

  return [
    { url: new URL("/", site).toString(), lastModified: updated, priority: 1 },
    { url: new URL("/pricing", site).toString(), lastModified: updated, priority: 0.8 },
    ...DOCS_SITEMAP_PATHS.map(path => ({ url: new URL(path, site).toString(), lastModified: updated, priority: 0.5 })),
    { url: new URL("/terms", site).toString(), lastModified: updated, priority: 0.3 },
    { url: new URL("/privacy", site).toString(), lastModified: updated, priority: 0.3 },
  ];
}
