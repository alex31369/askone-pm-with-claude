import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

// The landing renders Clerk's pricing table; nothing here is about it.
vi.mock("@clerk/nextjs", () => ({ PricingTable: () => null }));
import { Landing } from "@/components/screens/Landing";
import DocsIndex from "@/app/docs/page";
import ZoomGuide from "@/app/docs/zoom/page";
import McpGuide from "@/app/docs/mcp/page";
import MeetGuide from "@/app/docs/meet/page";
import ChatGptGuide from "@/app/docs/chatgpt/page";
import { MARKETPLACE_LISTINGS, MCP_DIRECTORY_LISTINGS } from "@/lib/marketplace";

/* The meeting apps' published listings (both live 2026-10-06) and the ChatGPT
 * plugin's (published by 2026-11-09), linked from askone.org so a visitor
 * installs in one click (owner, BACKLOG item 12).
 * The addresses are literals here on purpose: they are the vendors' and
 * cannot be derived, so a listing that moves, or a constant edited by
 * mistake, has to fail somewhere rather than leave dead links. */

const ZOOM = "https://marketplace.zoom.us/apps/TOnSQOElR1GxRR5EBNrOOw";
const MEET = "https://workspace.google.com/marketplace/app/askone/442217458175";
const CHATGPT = "https://chatgpt.com/plugins/plugin_asdk_app_6adb84711a4081919a0fdcb8bc84a4a8";

const hrefs = (html: string) => [...html.matchAll(/<a [^>]*href="([^"]+)"/g)].map(match => match[1].replace(/&amp;/g, "&"));
const textOf = (html: string, href: string) =>
  [...html.matchAll(/<a [^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/g)].filter(([, at]) => at === href).map(([, , inner]) => inner.replace(/<[^>]+>/g, "").trim());

describe("the published marketplace listings", () => {
  it("are the exact addresses the vendors published", () => {
    expect(MARKETPLACE_LISTINGS.zoom.url).toBe(ZOOM);
    expect(MARKETPLACE_LISTINGS.meet.url).toBe(MEET);
    expect(MARKETPLACE_LISTINGS.zoom.marketplace).toBe("Zoom App Marketplace");
    expect(MARKETPLACE_LISTINGS.meet.marketplace).toBe("Google Workspace Marketplace");
    expect(MARKETPLACE_LISTINGS.chatgpt.url).toBe(CHATGPT);
    expect(MARKETPLACE_LISTINGS.chatgpt.marketplace).toBe("ChatGPT plugin directory");
  });

  it("are linked from the landing, one install button per listing", () => {
    const html = renderToStaticMarkup(createElement(Landing, { origin: "https://askone.test" }));
    expect(textOf(html, ZOOM)).toEqual(["Get it for Zoom"]);
    expect(textOf(html, MEET)).toEqual(["Get it for Google Meet"]);
    expect(textOf(html, CHATGPT)).toEqual(["Get it for ChatGPT"]);
  });

  it("are all linked from the docs index, under Integrations", () => {
    const html = renderToStaticMarkup(createElement(DocsIndex));
    const integrations = html.slice(html.indexOf("<h2>Integrations</h2>"), html.indexOf("<h2>Support</h2>"));
    expect(hrefs(integrations)).toEqual(expect.arrayContaining([ZOOM, MEET, CHATGPT]));
    expect(textOf(integrations, ZOOM)).toEqual(["Zoom App Marketplace"]);
    expect(textOf(integrations, MEET)).toEqual(["Google Workspace Marketplace"]);
    expect(textOf(integrations, CHATGPT)).toEqual(["ChatGPT plugin directory"]);
  });

  it("is the Zoom guide's first step for adding the app", () => {
    const html = renderToStaticMarkup(createElement(ZoomGuide));
    const adding = html.slice(html.indexOf("Adding the app"), html.indexOf("Using it during a meeting"));
    expect(hrefs(adding)).toEqual([ZOOM]);
    expect(textOf(adding, ZOOM)).toEqual(["AskOne on the Zoom App Marketplace"]);
    expect(hrefs(html)).not.toContain(MEET);
  });

  it("is the Meet guide's first step for adding the add-on, and Zoom's listing is nowhere on it", () => {
    const html = renderToStaticMarkup(createElement(MeetGuide));
    const [from, to] = [html.indexOf("<h2>Adding the add-on</h2>"), html.indexOf("<h2>Using it during a call</h2>")];
    expect(from).toBeGreaterThan(0); // both headings exist, so the slice is the section
    expect(to).toBeGreaterThan(from);
    const adding = html.slice(from, to);
    expect(hrefs(adding)).toEqual([MEET]);
    expect(textOf(adding, MEET)).toEqual(["AskOne on the Google Workspace Marketplace"]);
    expect(hrefs(html)).not.toContain(ZOOM);
  });

  it("is the ChatGPT guide's first step for adding the plugin, and neither meeting listing is on it", () => {
    const html = renderToStaticMarkup(createElement(ChatGptGuide));
    const [from, to] = [html.indexOf("<h2>Adding the plugin</h2>"), html.indexOf("<h2>What you can ask for</h2>")];
    expect(from).toBeGreaterThan(0);
    expect(to).toBeGreaterThan(from);
    const adding = html.slice(from, to);
    expect(hrefs(adding)).toEqual([CHATGPT]);
    expect(textOf(adding, CHATGPT)).toEqual(["AskOne in the ChatGPT plugin directory"]);
    expect(hrefs(html)).not.toContain(ZOOM);
    expect(hrefs(html)).not.toContain(MEET);
  });
});

const SMITHERY = "https://smithery.ai/servers/phuryn/askone";
const GLAMA = "https://glama.ai/mcp/servers/phuryn/askone";
const MCP_SO = "https://mcp.so/servers/askone-live-q-a-and-polls";

describe("the MCP directory listings", () => {
  it("are the exact addresses the directories published", () => {
    expect(MCP_DIRECTORY_LISTINGS.map(listing => listing.url)).toEqual([SMITHERY, GLAMA, MCP_SO]);
  });

  it("are linked from the MCP guide's Source and listings, and nowhere else on it", () => {
    const html = renderToStaticMarkup(createElement(McpGuide));
    const listings = html.slice(html.indexOf("<h2>Source and listings</h2>"));
    expect(hrefs(listings)).toEqual(expect.arrayContaining([SMITHERY, GLAMA, MCP_SO]));
    expect(textOf(listings, SMITHERY)).toEqual(["smithery.ai/servers/phuryn/askone"]);
    for (const url of [SMITHERY, GLAMA, MCP_SO]) expect(hrefs(html).filter(href => href === url)).toHaveLength(1);
  });
});
