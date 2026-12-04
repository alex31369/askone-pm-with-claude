import { readFileSync } from "node:fs";
import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
vi.mock("@clerk/nextjs", () => ({ OrganizationSwitcher: () => null, useOrganization: () => ({ organization: null }) }));
vi.mock("@/app/invoice-page-actions", () => ({ saveInvoiceBillingDetails: vi.fn(), askForInvoiceCorrection: vi.fn(), requestInvoiceNow: vi.fn(), loadOrganizationInvoicePage: vi.fn() }));
vi.mock("@/app/token-actions", () => ({ createToken: vi.fn(), loadApiTokens: vi.fn(), revokeToken: vi.fn() }));
vi.mock("@/app/logo-actions", () => ({ loadWorkspaceLogo: vi.fn(), saveWorkspaceLogo: vi.fn() }));
import { OrganizationInvoices } from "@/components/screens/Invoices";
import { ApiTokens } from "@/components/screens/ApiTokens";
import { WorkspaceLogo } from "@/components/screens/WorkspaceLogo";

// Owner, 2026-11-17, with screenshots of Invoices beside Clerk's Billing: "I'd use styles of
// built-in sections. We need "Invoices" at the top, X button on the right, our sections below."
// Then: "Same problem for Tokens and Org logo." Clerk mounts a custom page with no title of
// its own, so ours opened on a boxed panel whose corner sat under the modal's close button.
// Each custom page now starts with its title, level with the X as Clerk's own pages are, and
// its sections are Clerk's: a hairline above, the label beside the content.
const switcher = readFileSync(new URL("../../src/components/screens/WorkspaceOrganizationSwitcher.tsx", import.meta.url), "utf8");
const pages: [string, ReactElement][] = [
  ["Invoices", createElement(OrganizationInvoices)],
  ["Organization logo", createElement(WorkspaceLogo)],
  ["API tokens", createElement(ApiTokens)],
];

describe("our pages in Clerk's organization profile look like its built-in pages", () => {
  it.each(pages)("%s starts with its menu label as the page title, never with a boxed panel", (label, page) => {
    expect(switcher).toContain(`label="${label}"`);
    const markup = renderToStaticMarkup(page);
    expect(markup.startsWith(`<div class="profile-page"><h1 class="profile-page__title">${label}</h1>`), markup.slice(0, 160)).toBe(true);
    expect(markup).toContain('class="profile-section');
    expect(markup).not.toMatch(/^<div class="profile-page"><h1[^>]*>[^<]*<\/h1><section class="panel/);
  });

  it("is not wrapped in a panel by the switcher either", () => {
    expect(switcher).not.toMatch(/<Panel>\s*<PanelPane>\s*<WorkspaceLogo/);
  });

  it("names the invoice list Documents, so the page title is not repeated under it", () => {
    const markup = renderToStaticMarkup(createElement(OrganizationInvoices));
    expect(markup.match(/>Invoices</g)).toHaveLength(1);
    expect(markup).toContain(">Billing details<"); expect(markup).toContain(">Documents<");
  });

  it("stacks a section at Clerk's own switch point: 992 px stacked, 993 side by side (2026-11-17)", () => {
    const kit = readFileSync(new URL("../../design/kit.css", import.meta.url), "utf8");
    expect(kit).toMatch(/@media \(max-width: 62em\) \{[^}]*\.profile-section \{[^}]*grid-template-columns: minmax\(0, 1fr\)/);
  });
});

// Seen on production 2026-11-21: "Created 2026-10-06 · Last used 2026-10-06T11:50:45.478Z".
describe("the API tokens page", () => {
  it("prints both of a token's dates the same way, as a date", () => {
    const markup = renderToStaticMarkup(createElement(ApiTokens, { tokens: [{ id: "t1", name: "FAQ", kid: "kid-safe-1234", scopes: ["rooms:read"],
      created_at: "2026-10-06T09:12:03.001Z", last_used_at: "2026-10-06T11:50:45.478Z", revoked_at: null }] }));
    expect(markup).toContain("Created 2026-10-06 · Last used 2026-10-06<");
    expect(markup).not.toMatch(/T\d{2}:\d{2}/);
  });
});
