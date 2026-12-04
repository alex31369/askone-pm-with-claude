import { describe, expect, it } from "vitest";

import { homeStructuredData, jsonLd } from "@/lib/structured-data";

/* The homepage's JSON-LD (`src/lib/structured-data.ts`). What it says against
 * the served page is `tests/e2e/landing.spec.ts`; this holds its shape. */

describe("the homepage's structured data", () => {
  const data = homeStructuredData(new URL("https://askone.test"));
  const graph = data["@graph"];

  it("is absolute on the site's own host", () => {
    for (const node of graph) expect(node["@id"]).toMatch(/^https:\/\/askone\.test\/#\w+$/);
    expect(graph.map(node => node["@type"])).toEqual(["Organization", "WebSite", "WebApplication"]);
  });

  it("points every reference at a node it carries", () => {
    const ids = new Set(graph.map(node => node["@id"]));
    const references = JSON.stringify(data).match(/\{"@id":"[^"]+"\}/g) ?? [];
    expect(references.length).toBeGreaterThan(0);
    for (const reference of references) expect(ids.has(JSON.parse(reference)["@id"])).toBe(true);
  });

  it("cannot close the script element it is served in", () => {
    expect(jsonLd({ name: "</script><script>alert(1)</script>" })).not.toContain("<");
    expect(JSON.parse(jsonLd({ name: "</script>" })).name).toBe("</script>");
  });
});
