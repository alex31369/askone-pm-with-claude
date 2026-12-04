import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import type { Metadata } from "next";
import type { ComponentType } from "react";
import { getPathMatch } from "next/dist/shared/lib/router/utils/path-match";
import { parse } from "postcss";
import { describe, expect, it } from "vitest";

import nextConfig from "../../next.config";
import robots from "@/app/robots";
import sitemap from "@/app/sitemap";
import DocsIndex, { metadata as indexMetadata } from "@/app/docs/page";
import OpenARoom, { metadata as openARoomMetadata } from "@/app/docs/open-a-room/page";
import InviteParticipants, { metadata as inviteMetadata } from "@/app/docs/invite-participants/page";
import PublishASurvey, { metadata as surveyMetadata } from "@/app/docs/publish-a-survey/page";
import Moderation, { metadata as moderationMetadata } from "@/app/docs/moderation/page";
import SurveyResults, { metadata as resultsMetadata } from "@/app/docs/survey-results/page";
import CloseARoom, { metadata as closeMetadata } from "@/app/docs/close-a-room/page";
import Mcp, { metadata as mcpMetadata } from "@/app/docs/mcp/page";
import Meet, { metadata as meetMetadata } from "@/app/docs/meet/page";
import Slides, { metadata as slidesMetadata } from "@/app/docs/slides/page";
import { metadata as zoomMetadata } from "@/app/docs/zoom/page";
import { metadata as chatgptMetadata } from "@/app/docs/chatgpt/page";
import { DOCS_GUIDES, DOCS_INDEX, DOCS_INTEGRATIONS, DOCS_SITEMAP_PATHS } from "@/lib/docs";
import { headings, links, markup, source, text } from "./support/docs";

/* The documentation section as a whole: the registry in `src/lib/docs.ts`
 * against the pages that exist, the sitemap, the `/documentation` redirect, the
 * kit rules the guides introduced, and the properties every guide must share
 * (heading order, the way back to the index, links that resolve). Each guide's
 * own facts are pinned in its own `docs-<slug>.test.ts`. */

/** Every guide on the shared `DocsGuide` frame, keyed by route. `/docs/zoom`
 *  and `/docs/chatgpt` predate it and keep their own tests; `/docs/meet`
 *  (`2026-10-09`) has its own test as well as this frame. */
const GUIDES: Record<string, [ComponentType, Metadata]> = {
  "/docs/open-a-room": [OpenARoom, openARoomMetadata],
  "/docs/invite-participants": [InviteParticipants, inviteMetadata],
  "/docs/publish-a-survey": [PublishASurvey, surveyMetadata],
  "/docs/moderation": [Moderation, moderationMetadata],
  "/docs/survey-results": [SurveyResults, resultsMetadata],
  "/docs/close-a-room": [CloseARoom, closeMetadata],
  "/docs/mcp": [Mcp, mcpMetadata],
  "/docs/meet": [Meet, meetMetadata],
  "/docs/slides": [Slides, slidesMetadata],
};
const REGISTERED = [...DOCS_GUIDES, ...DOCS_INTEGRATIONS];
const APP = join(process.cwd(), "src", "app");

/** A route this app serves as a page, read from the filesystem. */
const pageExists = (path: string) => existsSync(join(APP, ...path.split("/").filter(Boolean), "page.tsx"));

describe("the docs registry and the pages agree", () => {
  it("has a page for every registered entry, and an entry for every page under /docs", () => {
    for (const entry of [DOCS_INDEX, ...REGISTERED]) expect(pageExists(entry.href), entry.href).toBe(true);
    const onDisk = readdirSync(join(APP, "docs"), { withFileTypes: true })
      .filter(entry => entry.isDirectory() && existsSync(join(APP, "docs", entry.name, "page.tsx")))
      .map(entry => `/docs/${entry.name}`).sort();
    expect(onDisk).toEqual(REGISTERED.map(entry => entry.href).sort());
  });

  it("gives each new guide its registry title, summary and canonical, and no openGraph", () => {
    expect(Object.keys(GUIDES).sort()).toEqual(
      REGISTERED.filter(entry => !["/docs/zoom", "/docs/chatgpt"].includes(entry.href)).map(entry => entry.href).sort());
    for (const [entry, meta] of [[DOCS_INDEX, indexMetadata] as const,
      ...REGISTERED.filter(entry => GUIDES[entry.href]).map(entry => [entry, GUIDES[entry.href][1]] as const)]) {
      expect(meta.title, entry.href).toBe(entry.title);
      expect(meta.description, entry.href).toBe(entry.summary);
      expect(meta.alternates?.canonical, entry.href).toBe(entry.href);
      // A page declaring `openGraph` discards its own share image.
      expect(meta.openGraph, entry.href).toBeUndefined();
    }
  });

  it("names the two older integration pages by the titles they carry", () => {
    // The index links them by the registry's words; those must be the pages' own.
    expect(REGISTERED.find(entry => entry.href === "/docs/zoom")?.title).toBe(zoomMetadata.title);
    expect(REGISTERED.find(entry => entry.href === "/docs/chatgpt")?.title).toBe(chatgptMetadata.title);
  });
});

describe("every guide has the same frame", () => {
  it.each(Object.keys(GUIDES))("%s: one h1 with its title, no skipped level, Support last", href => {
    const html = markup(GUIDES[href][0]);
    const levels = headings(html);
    expect(levels[0]).toEqual([1, REGISTERED.find(entry => entry.href === href)!.title]);
    expect(levels.filter(([level]) => level === 1)).toHaveLength(1);
    for (let at = 1; at < levels.length; at += 1) {
      expect(levels[at][0] - levels[at - 1][0], JSON.stringify(levels[at])).toBeLessThanOrEqual(1);
    }
    expect(levels.at(-1)).toEqual([2, "Support"]);
  });

  it.each(Object.keys(GUIDES))("%s: links back to the index and to /support, and every internal link resolves", href => {
    const html = markup(GUIDES[href][0]);
    expect(html).toMatch(/<a href="\/docs">All documentation<\/a>/);
    expect(links(html)).toContain("/support");
    for (const target of links(html).filter(link => link.startsWith("/"))) {
      expect(pageExists(target.split(/[?#]/)[0]), `${href} links to ${target}`).toBe(true);
    }
  });

  it.each(Object.keys(GUIDES))("%s: never says the AI judges topicality", href => {
    // The one claim AI moderation must never make: it
    // judges civility and good faith, never whether a question is on topic.
    // The disclosure that says so is the one permitted mention.
    const copy = text(markup(GUIDES[href][0])).replace("It never judges whether a question is on topic.", "");
    const claims = copy.split(/(?<=[.!?:;])\s+/).filter(sentence => /\b(?:AI|model)\b/.test(sentence)
      && /\b(?:off[- ]topic|on[- ]topic|topicality|irrelevant|unrelated|relevance)\b/i.test(sentence));
    expect(claims).toEqual([]);
  });

  it("would catch a topicality claim, so the guard above is not vacuous", () => {
    const sample = "AI moderation hides abuse. The AI also rejects off-topic questions.";
    const claims = sample.split(/(?<=[.!?:;])\s+/).filter(sentence => /\b(?:AI|model)\b/.test(sentence)
      && /\b(?:off[- ]topic|on[- ]topic|topicality|irrelevant|unrelated|relevance)\b/i.test(sentence));
    expect(claims).toEqual(["The AI also rejects off-topic questions."]);
  });
});

describe("the sitemap carries the documentation", () => {
  const paths = sitemap().map(entry => new URL(entry.url).pathname);

  it("lists the index, every guide and the MCP page, once each, and every listed page exists", () => {
    expect(paths).toContain("/pricing"); // the real sitemap, not an empty list
    for (const path of ["/docs", ...DOCS_GUIDES.map(guide => guide.href), "/docs/mcp"]) {
      expect(paths, path).toContain(path);
    }
    expect(new Set(paths).size).toBe(paths.length);
    for (const path of paths) expect(pageExists(path), path).toBe(true);
    expect(DOCS_SITEMAP_PATHS.every(path => paths.includes(path))).toBe(true);
  });

  it("keeps the vendor support pages out: support material for one integration, not pages to be found", () => {
    // `884213c`: `/docs/zoom` was written for the Zoom listing and left out of
    // the sitemap because it serves one integration; `/docs/meet` follows it.
    // The proof the list is real is the test above, which reads `/docs` here.
    for (const path of ["/docs/zoom", "/docs/meet", "/docs/slides", "/docs/chatgpt"]) {
      expect(paths, path).not.toContain(path);
      expect(DOCS_INTEGRATIONS.find(item => item.href === path)?.sitemap, path).toBe(false);
    }
  });

  it("is reachable by crawlers: nothing under /docs is disallowed", () => {
    const { rules } = robots();
    const disallowed = (Array.isArray(rules) ? rules : [rules]).flatMap(rule => [rule.disallow ?? []].flat());
    expect(disallowed.length).toBeGreaterThan(0);
    for (const path of DOCS_SITEMAP_PATHS) expect(disallowed.some(prefix => path.startsWith(prefix)), path).toBe(false);
  });
});

describe("/documentation redirects to /docs", () => {
  it("is permanent, for the index and for every guide's path", async () => {
    const redirects = await nextConfig.redirects!();
    const documentation = redirects.filter(rule => rule.source.startsWith("/documentation"));
    expect(documentation).toHaveLength(2);
    for (const rule of documentation) expect(rule).toMatchObject({ permanent: true });

    /** Resolve a request the way Next does: the first rule whose source
     *  matches wins, and `:path*` carries the rest of the path across. */
    const resolve = (pathname: string) => {
      for (const rule of documentation) {
        const params = getPathMatch(rule.source)(pathname);
        if (!params) continue;
        return rule.destination.replace(/\/:path\*$/, params.path ? `/${[params.path].flat().join("/")}` : "");
      }
      return null;
    };
    expect(resolve("/documentation")).toBe("/docs");
    expect(resolve("/documentation/")).toBe("/docs");
    for (const guide of [...DOCS_GUIDES, ...DOCS_INTEGRATIONS]) {
      const target = resolve(guide.href.replace(/^\/docs/, "/documentation"));
      expect(target).toBe(guide.href);
      expect(pageExists(target!)).toBe(true);
    }
    expect(resolve("/docs")).toBeNull();
    expect(resolve("/documentations")).toBeNull();
  });
});

describe("the kit styles every form the guides introduced", () => {
  const kit = parse(source("design/kit.css"));
  const rule = (selector: string) => {
    const found: Record<string, string> = {};
    kit.walkRules(node => {
      if (node.selector !== selector || node.parent?.type !== "root") return;
      node.walkDecls(declaration => { found[declaration.prop] = declaration.value; });
    });
    return found;
  };

  it("has an h3 below h2 in the same display face", () => {
    // The guides are the first pages with `h3` sections in quantity; without a
    // rule the global reset paints them as body text (the `.prose ol` receipt).
    const h2 = rule(".prose h2");
    const h3 = rule(".prose h3");
    expect(h3["font-family"]).toBe(h2["font-family"]);
    expect(h3["font-size"]).toBe("var(--fs-display-xs)");
    expect(h2["font-size"]).toBe("var(--fs-display-s)");
  });

  it("sets code in the reading face and keeps a code block's lines while still wrapping", () => {
    // No third face (`design/README.md`); `pre-wrap` keeps indentation and
    // line breaks, and still wraps a long command inside a phone's column.
    // Both elements: the reset gives each a monospace stack, and a `pre`
    // left alone is what its `code` inherits whenever the face is unresolved.
    expect(rule(".prose code")["font-family"]).toBe("var(--font-body)");
    const pre = rule(".prose pre");
    expect(pre["font-family"]).toBe("var(--font-body)");
    expect(pre["white-space"]).toBe("pre-wrap");
    expect(pre.background).toBe(rule(".prose__box").background);
    expect(pre["box-shadow"]).toBe(rule(".prose__box")["box-shadow"]);
  });

  it("styles a table as reference: pre's size and line height, the room list's hairline between rows", () => {
    // The REST reference on `/docs/mcp` is the first prose table; without a
    // rule Tailwind's preflight paints it with no padding and no rows. Pinned
    // to its siblings rather than to literals, so a change to one moves both.
    const table = rule(".prose table");
    const pre = rule(".prose pre");
    expect(table["font-size"]).toBe(pre["font-size"]);
    expect(table["line-height"]).toBe(pre["line-height"]);
    expect(table["border-collapse"]).toBe("collapse");
    const cell = rule(".prose th, .prose td");
    expect(cell["border-bottom"]).toBe(rule(".table__head")["border-bottom"]);
    expect(cell["text-align"]).toBe("left");
    expect(cell.padding).toBeDefined();
    expect(rule(".prose th").color).toBe(rule(".prose strong").color);
  });

  it("has call sites: the guides really render h3, pre, code and a table", () => {
    // A rule with no call site is a comment with a test attached.
    const all = Object.values(GUIDES).map(([page]) => markup(page)).join("");
    expect(all).toMatch(/<h3>/);
    expect(all).toMatch(/<pre><code>/);
    expect(all).toMatch(/<code>[^<]+<\/code>/);
    expect(all).toMatch(/<table><thead><tr><th>/);
  });
});

describe("the documentation home", () => {
  const html = markup(DocsIndex);

  it("says what AskOne is in two sentences, then groups Guides and Integrations", () => {
    expect(headings(html)).toEqual([[1, "Documentation"], [2, "Guides"], [2, "Integrations"], [2, "Support"]]);
    const intro = text(html.match(/<\/p><p>([\s\S]*?)<\/p>/)![1]);
    expect(intro.match(/[.!?](?:\s|$)/g)).toHaveLength(2);
    expect(intro).toMatch(/no account and no app/);
  });

  it("links every guide under Guides and every integration under Integrations, in registry order", () => {
    const section = (from: string, to: string) => html.slice(html.indexOf(`<h2>${from}</h2>`), html.indexOf(`<h2>${to}</h2>`));
    expect(links(section("Guides", "Integrations"))).toEqual(DOCS_GUIDES.map(guide => guide.href));
    // The section also links the vendors' listings, which are not pages
    // of this site (`marketplace-links.test.ts`); the registry is its own links.
    expect(links(section("Integrations", "Support")).filter(link => link.startsWith("/"))).toEqual(DOCS_INTEGRATIONS.map(item => item.href));
    for (const entry of REGISTERED) expect(text(html)).toContain(`${entry.title} — ${entry.summary}`.replace(/’/g, "'"));
  });

  it("is reached from the support page", () => {
    expect(source("src/app/support/page.tsx")).toContain('<Link href="/docs">Documentation</Link>');
  });
});
