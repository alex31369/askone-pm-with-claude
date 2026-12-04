import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("@clerk/nextjs", async () => {
  const { createElement } = await import("react");
  function ProfilePage({ label, url, children }: { label: string; url: string; children: ReactNode }) {
    return createElement("section", { "data-label": label, "data-url": url }, children);
  }
  const OrganizationSwitcher = Object.assign(
    ({ children }: { children?: ReactNode }) => createElement("div", { "data-switcher": true }, children),
    { OrganizationProfilePage: ProfilePage },
  );
  return { OrganizationSwitcher, useOrganization: () => ({ organization: { id: "org_fixture" } }) };
});
vi.mock("@/components/screens/ApiTokens", () => ({ ApiTokens: () => createElement("p", null, "Token page") }));
vi.mock("@/components/screens/WorkspaceLogo", () => ({ WorkspaceLogo: () => createElement("p", null, "Logo page") }));
vi.mock("@/components/screens/Invoices", () => ({ OrganizationInvoices: () => createElement("p", null, "Invoice page") }));

import { WorkspaceOrganizationSwitcher } from "@/components/screens/WorkspaceOrganizationSwitcher";

describe("Clerk organization-profile custom pages", () => {
  it.each([
    [false, false], [true, false], [false, true], [true, true],
  ])("gates logo=%s and tokens=%s on their exact permissions", (canManage, canTokens) => {
    const markup = renderToStaticMarkup(createElement(WorkspaceOrganizationSwitcher, { canManage, canTokens, canBilling: false }));
    expect(markup.includes('data-url="organization-logo"')).toBe(canManage);
    expect(markup.includes('data-label="Organization logo"')).toBe(canManage);
    expect(markup.includes('data-url="api-tokens"')).toBe(canTokens);
    expect(markup.includes('data-label="API tokens"')).toBe(canTokens);
  });
  it.each([false, true])("gates invoices on billing:manage=%s independently of the other permissions", canBilling => {
    const markup = renderToStaticMarkup(createElement(WorkspaceOrganizationSwitcher, { canManage: false, canTokens: false, canBilling }));
    expect(markup.includes('data-url="askone-invoices"')).toBe(canBilling);
    if (canBilling) expect(markup.indexOf('data-label="billing"')).toBeLessThan(markup.indexOf('data-label="Invoices"'));
    // Unlisted native defaults must keep their leading root position. Listing
    // General/Members too can promote an additional vendor default to root.
    expect(markup).not.toContain('data-label="general"');
    expect(markup).not.toContain('data-label="members"');
  });
});
