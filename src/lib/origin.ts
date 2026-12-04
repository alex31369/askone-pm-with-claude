/* The origin check on every mutation.

   Next verifies Origin against Host for Server Actions on its own. This check
   is stricter in one way and kinder in another: fetch metadata decides first,
   so a real browser post with a `null` Origin passes, and a same-site but
   cross-origin one does not. Pure — the request-reading wrapper lives in
   `request.ts`.

   Fetch metadata decides first. The browser sets `Sec-Fetch-Site` whatever the
   referrer policy, and a page's script cannot set it; `Origin` is `null` on a
   form post from a page served with `Referrer-Policy: no-referrer` (every
   `/embed` page, `next.config.ts`) or from a sandboxed frame, so an Origin-only
   check refuses every real person there while a unit test with a tidy Origin
   stays green. `Origin` decides alone only when no fetch metadata arrives.
   (`2026-10-03`, the Meet sign-in outage, whose repair lived only in a route
   since deleted; `2026-11-07`, the `saas-authorization` skill's
   threat-model.md § The origin check, applied to the shared check.) */

export function isSameOrigin(origin: string | null, host: string | null, fetchSite: string | null = null): boolean {
  if (fetchSite !== null) return fetchSite === "same-origin";
  if (!host) return false;
  // Without fetch metadata, a same-origin post sends its Origin; anything
  // without one is a client we do not serve.
  if (!origin) return false;
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}
