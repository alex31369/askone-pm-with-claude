import { COMPANY } from "@/lib/legal";
import { PITCH, SITE_NAME } from "@/lib/metadata";
import { FREE } from "@/lib/plan";

/* The homepage's JSON-LD: who makes AskOne and what it is, for search engines
 * and AI answers that read the served HTML and run no script. Every field is
 * something a visitor can see on the site: the name, the pitch, the company in
 * the footer, the free plan on /pricing, the public repository linked from
 * /docs/mcp. A field the site does not show is a claim nobody reviews, so add
 * one here only with the page that shows it. */

export const PUBLIC_REPOSITORY = "https://github.com/phuryn/askone";

export function homeStructuredData(site: URL) {
  const home = new URL("/", site).href;
  const organization = `${home}#organization`;
  return {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "Organization",
        "@id": organization,
        name: SITE_NAME,
        url: home,
        logo: { "@type": "ImageObject", url: new URL("/apple-icon", site).href, width: 180, height: 180 },
        parentOrganization: { "@type": "Organization", name: COMPANY.name },
        sameAs: [PUBLIC_REPOSITORY],
      },
      {
        "@type": "WebSite",
        "@id": `${home}#website`,
        name: SITE_NAME,
        url: home,
        description: PITCH,
        publisher: { "@id": organization },
      },
      {
        "@type": "WebApplication",
        "@id": `${home}#app`,
        name: SITE_NAME,
        url: home,
        description: PITCH,
        applicationCategory: "BusinessApplication",
        operatingSystem: "Any",
        offers: { "@type": "Offer", name: FREE.planName, price: "0", priceCurrency: "USD", url: new URL("/pricing", site).href },
        publisher: { "@id": organization },
      },
    ],
  };
}

/** For a `<script type="application/ld+json">`: `<` is escaped, so no value
 *  can close the element it sits in. */
export function jsonLd(data: unknown): string {
  return JSON.stringify(data).replace(/</g, "\\u003c");
}
