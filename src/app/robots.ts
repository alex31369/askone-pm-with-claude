import type { MetadataRoute } from "next";
import { siteUrl } from "@/lib/site-url";

/** Crawlers must be allowed to fetch public rooms to see their noindex header. */
export default function robots(): MetadataRoute.Robots {
  return {
    rules: {
      userAgent: "*",
      allow: "/",
      disallow: ["/rooms/", "/sign-in/", "/sign-up/", "/health"],
    },
    sitemap: new URL("/sitemap.xml", siteUrl()).toString(),
  };
}
