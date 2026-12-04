import { readdirSync, readFileSync } from "node:fs";
import { inflateRawSync } from "node:zlib";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import ChatGptDocsPage, { metadata } from "@/app/docs/chatgpt/page";
import robots from "@/app/robots";
import sitemap from "@/app/sitemap";
import { ZOOM_HANDOFF_MAX_AGE, ZOOM_KEEP_ACTION } from "@/lib/zoom-policy";

/* The ChatGPT plugin listing's support URL. A reviewer reads it beside the
 * plugin, so what it says the plugin does must track the tools the plugin
 * actually declares, and it must keep adding, using and removing. */

const source = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");
const html = renderToStaticMarkup(createElement(ChatGptDocsPage));
const text = html.replace(/<[^>]*>/g, " ").replace(/&amp;/g, "&").replace(/\s+/g, " ");

describe("the ChatGPT support guide", () => {
  it("describes exactly the tools the plugin declares", () => {
    const tools = [...source("src/lib/chatgpt-plugin.ts").matchAll(/^\s{4}name: "(\w+)",$/gm)].map(match => match[1]);
    // A tool added or removed must reach this page: update its "What you can ask for" list, then this pin.
    expect(tools).toEqual(["create_qa_room", "create_survey", "get_results", "close_qa_room", "get_host_link"]);
    for (const capability of ["A live Q&A room", "A poll, quiz, rating or word cloud", "Results", "Closing a room", "A new host link"]) {
      expect(text).toContain(capability);
    }
  });

  it("carries adding, using and removing, in that order, and a support contact", () => {
    const headings = [...html.matchAll(/<h2>(.*?)<\/h2>/g)].map(match => match[1]);
    expect(headings.indexOf("Adding the plugin")).toBeLessThan(headings.indexOf("Running the session"));
    expect(headings.indexOf("Running the session")).toBeLessThan(headings.indexOf("Removing the plugin"));
    expect(headings.at(-1)).toBe("Support");
  });

  it("publishes the shared retention statement and the real host-link lifetime and keep action", () => {
    expect(html).toContain('data-retention="anonymous-zoom"');
    expect(text).toContain(`within ${ZOOM_HANDOFF_MAX_AGE / 60} minutes`);
    expect(text).toContain(ZOOM_KEEP_ACTION);
  });

  it("is reachable by crawlers and the listing, but stays out of the sitemap", () => {
    expect(metadata.alternates?.canonical).toBe("/docs/chatgpt");
    const rules = robots().rules;
    const disallowed = (Array.isArray(rules) ? rules : [rules]).flatMap(rule => [rule.disallow ?? []].flat());
    expect(disallowed.some(path => "/docs/chatgpt".startsWith(path))).toBe(false);
    // Evaluated, not grepped: the sitemap's docs paths come from
    // `src/lib/docs.ts`, so its source never names this page either way.
    const paths = sitemap().map(entry => new URL(entry.url).pathname);
    expect(paths).toContain("/pricing"); // the list read is the real sitemap
    expect(paths).toContain("/docs");
    expect(paths).not.toContain("/docs/chatgpt");
  });
});

describe("the plugin package's skill", () => {
  const skill = source("chatgpt-plugin/skills/audience-qa-and-polls/SKILL.md");
  const tools = [...source("src/lib/chatgpt-plugin.ts").matchAll(/^\s{4}name: "(\w+)",$/gm)].map(match => match[1]);

  it("has the frontmatter a skill is matched on", () => {
    expect(skill).toMatch(/^---\nname: audience-qa-and-polls\ndescription: .{100,}\n---\n/);
  });

  it("names every tool the server declares, so the workflow cannot drift from the tools", () => {
    expect(tools.length).toBeGreaterThan(0);
    for (const tool of tools) expect(skill).toContain(`\`${tool}\``);
  });

  it("is in the uploaded package with the manifest's version", () => {
    const manifest = JSON.parse(source("chatgpt-plugin/plugin.json"));
    expect(manifest.version).toMatch(/^\d+\.\d+\.\d+$/);
    expect(manifest.version).not.toBe("1.0.0"); // 1.0.0 was submitted without the skill
  });
});

/* The review's test cases travel in the ZIP (`extensions["com.openai"].review`;
 * the portal refuses a draft without them, 2026-10-23) and are run by the eval
 * harness from `evals/chatgpt-plugin/cases.json`. Two copies of one list drift,
 * as the listing doc's negatives already had, so the package is pinned to the
 * cases the harness actually runs. */
describe("the plugin package's review cases", () => {
  const review = JSON.parse(source("chatgpt-plugin/plugin.json")).extensions["com.openai"].review;
  const cases: { kind: string; prompt: string; expect: string[] }[] = JSON.parse(source("evals/chatgpt-plugin/cases.json")).cases;
  const tools = [...source("src/lib/chatgpt-plugin.ts").matchAll(/^\s{4}name: "(\w+)",$/gm)].map(match => match[1]);

  it("are the five positive and three negative cases OpenAI requires", () => {
    expect(review.test_cases.positive).toHaveLength(5);
    expect(review.test_cases.negative).toHaveLength(3);
  });

  it("are the eval harness's cases, prompt for prompt and tool for tool", () => {
    const positive = cases.filter(item => item.kind === "positive");
    expect(review.test_cases.positive.map((item: { prompt: string }) => item.prompt)).toEqual(positive.map(item => item.prompt));
    expect(review.test_cases.positive.map((item: { tools_triggered: string }) => item.tools_triggered.split(", "))).toEqual(positive.map(item => item.expect));
    expect(review.test_cases.negative.map((item: { prompt: string }) => item.prompt))
      .toEqual(cases.filter(item => item.kind === "negative").map(item => item.prompt));
  });

  it("carry the walkthrough video, which OpenAI requires for review of a plugin with an MCP server", () => {
    expect(review.demo_recording_url).toMatch(/^https:\/\/\S+$/);
  });

  it("name only tools the server declares, and every positive says what the reviewer should see", () => {
    for (const item of review.test_cases.positive) {
      for (const tool of item.tools_triggered.split(", ")) expect(tools).toContain(tool);
      expect(item.expected_behavior.length).toBeGreaterThan(40);
    }
  });
});

/* The package's server, and the ZIP that carries it. Left undeclared, the
 * portal takes the server for an OAuth one and asks for a reviewer account,
 * though the plugin has no sign-in: ChatGPT is the only caller of a tool and
 * `openai/subject` is the identity (`src/lib/chatgpt-plugin.ts`, 2026-10-23).
 * The ZIP is what the portal reads, so it must be the package as it stands. */
const zipEntries = (zip: Buffer) => {
  const end = zip.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  const entries = new Map<string, Buffer>();
  for (let at = zip.readUInt32LE(end + 16), n = zip.readUInt16LE(end + 10); n > 0; n--) {
    const [method, size, nameLength] = [zip.readUInt16LE(at + 10), zip.readUInt32LE(at + 20), zip.readUInt16LE(at + 28)];
    const local = zip.readUInt32LE(at + 42);
    const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
    const data = zip.subarray(start, start + size);
    entries.set(zip.toString("utf8", at + 46, at + 46 + nameLength), method === 8 ? inflateRawSync(data) : data);
    at += 46 + nameLength + zip.readUInt16LE(at + 30) + zip.readUInt16LE(at + 32);
  }
  return entries;
};

describe("the plugin package's server", () => {
  it("is the production endpoint, declared without sign-in", () => {
    expect(JSON.parse(source("chatgpt-plugin/mcp.json")).mcpServers).toEqual({ askone: {
      type: "streamable-http", url: "https://askone.org/api/chatgpt/mcp",
      extensions: { "com.openai": { auth: { type: "none" } } },
    } });
  });

});
