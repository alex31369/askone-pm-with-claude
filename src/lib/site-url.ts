/* The app's own public address, for the places that need it absolute:
   `metadataBase`, `robots.txt`, `sitemap.xml`.

   Not `requestOrigin()` — that reads headers, and metadata for a static page is
   produced at build time where there is no request. Not `env()` either: this
   has to work during a build with a partial environment rather than refuse to
   boot, because the cost of getting it wrong is a stale link in a preview, not
   a security hole.

   The order matters:
   - `APP_URL` is ours, and the one to set.
   - `URL` is Netlify's, set at build time to the site's primary address. It is
     the fallback because a deploy that forgot `APP_URL` would otherwise emit
     `og:image` and `sitemap.xml` pointing at localhost — links that resolve to
     nothing on every machine but the one that built them. (`2026-09-04`.)
   - localhost is for `next build` on a laptop, and nowhere else. */
export function siteUrl(): URL {
  return new URL(process.env.APP_URL || process.env.URL || "http://localhost:3000");
}

/** The bare host, for prose a reader types or reads: `askone.org` in
 *  production, `devpm.askone.org` on the hosted development site. */
export function siteHost(): string {
  return siteUrl().host;
}
