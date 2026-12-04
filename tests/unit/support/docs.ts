import { readFileSync } from "node:fs";
import { createElement, type ComponentType } from "react";
import { renderToStaticMarkup } from "react-dom/server";

/* Shared by the `/docs` guide tests. The approach is `docs-zoom.test.ts`'s: a
 * guide repeats the product's own control names in prose, which is exactly
 * what a rename sweep misses, so every control a guide
 * names in bold is pinned against the file that renders it, and every claim
 * that has a source of truth is checked against that source rather than
 * against a literal. */

export const source = (path: string) => readFileSync(new URL(`../../../${path}`, import.meta.url), "utf8");

/** Typography levelled, so a guide's `&rsquo;` matches a component's `'`, and
 *  an em dash, middot or ellipsis matches whichever form the source uses. Tags
 *  are deliberately not stripped here: a label is as likely to sit in a JSX
 *  attribute as in a text node. */
export const normalise = (value: string) =>
  value
    .replace(/&mdash;/g, "—").replace(/&middot;/g, "·").replace(/&hellip;/g, "…").replace(/&ndash;/g, "–")
    .replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#x27;/g, "'")
    .replace(/&rsquo;|&lsquo;|[‘’]/g, "'")
    .replace(/&ldquo;|&rdquo;|[“”]/g, '"')
    .replace(/\s+/g, " ");

export const markup = (page: ComponentType) => renderToStaticMarkup(createElement(page));

/** The page as a reader gets it: tags gone, typography levelled. */
export const text = (html: string) => normalise(html.replace(/<[^>]*>/g, " "));

/** Headings in document order, as `[level, text]`. */
export const headings = (html: string): [number, string][] =>
  [...html.matchAll(/<h([1-6])[^>]*>([\s\S]*?)<\/h\1>/g)].map(match => [Number(match[1]), text(match[2]).trim()]);

/** Every bolded phrase — the guides' convention for a control's name. */
export const bolded = (html: string) =>
  [...html.matchAll(/<strong>([\s\S]*?)<\/strong>/g)].map(match => text(match[1]).trim());

export const links = (html: string) => [...html.matchAll(/<a [^>]*href="([^"]+)"/g)].map(match => match[1]);
