import type { ReactNode } from "react";
import { Screen } from "@/components/kit";
import { currentCaller } from "@/lib/session";
import { SiteNav } from "./SiteNav";

/** The frame of the public reading pages (docs, privacy, terms, support): the
 *  landing's bar over the page's own `Prose` column, with `Screen`'s shared
 *  footer below. A route layout rather than part of each page, so the pages
 *  stay synchronous (the docs tests render them with `renderToStaticMarkup`)
 *  and the one `auth()` call lives here. `auth()` verifies the session without a
 *  network call, and Clerk's middleware already runs on these routes. */
export async function PublicLayout({ children }: { children: ReactNode }) {
  const caller = await currentCaller();
  return (
    <Screen>
      <div className="site-bar">
        <SiteNav signedIn={!!caller} />
      </div>
      {children}
    </Screen>
  );
}
