import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { ISSUE_TRACKER_URL, STATUS_PAGE_URL } from "@/lib/status-page";

/* `/support` is the ChatGPT plugin listing's required supportURL. It must
 * always carry a way to reach a person, whether or not the mailbox variable is
 * set, plus the status page, the issue tracker, the documentation and the
 * integration guides. It is also the Meet listing's Support link (read off the
 * public listing, 2026-10-09), so it links the Meet guide. */

async function render(email: string) {
  vi.resetModules();
  vi.stubEnv("NEXT_PUBLIC_LEGAL_CONTACT_EMAIL", email);
  const { default: SupportPage, metadata } = await import("@/app/support/page");
  vi.unstubAllEnvs();
  return { html: renderToStaticMarkup(createElement(SupportPage)), metadata };
}

describe("the support page", () => {
  it("gives the configured mailbox when there is one", async () => {
    const { html, metadata } = await render("help@example.com");
    expect(html).toContain('href="mailto:help@example.com"');
    expect(metadata.alternates?.canonical).toBe("/support");
  });

  it("falls back to the registered postal address, never an invented mailbox", async () => {
    const { html } = await render("");
    expect(html).not.toContain("mailto:");
    expect(html).toMatch(/Write to HURYN/);
  });

  it("links the status page, the issue tracker, the documentation, the integration guides and the legal pages", async () => {
    const { html } = await render("help@example.com");
    for (const href of [STATUS_PAGE_URL, ISSUE_TRACKER_URL, "/docs", "/docs/chatgpt", "/docs/zoom", "/docs/meet", "/docs/slides", "/privacy", "/terms"]) {
      expect(html).toContain(`href="${href}"`);
    }
  });

  it("is the footer's status address too, so the two cannot drift", () => {
    expect(readFileSync("src/components/kit/Foot.tsx", "utf8")).toContain('from "@/lib/status-page"');
  });
});
