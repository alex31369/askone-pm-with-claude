import { readdirSync, readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import PrivacyPage from "@/app/privacy/page";
import TermsPage from "@/app/terms/page";
import { PERMISSIONS_BY_ROLE } from "@/lib/authz";

// Phase 013 (2026-11-17): invoices and billing details live in the invoice
// service, never in AskOne's database, and the owner keeps issued invoices:
// legal obligation for the statutory period, legitimate interest after it, no
// consent and no deletion job. The pages say exactly that and promise no
// deletion of an issued invoice.
const text = (html: string) => html.replace(/<[^>]+>/g, "").replace(/&rsquo;|’/g, "'").replace(/&#x27;/g, "'").replace(/\s+/g, " ");
const privacy = text(renderToStaticMarkup(createElement(PrivacyPage)));
const terms = text(renderToStaticMarkup(createElement(TermsPage)));
const migrations = new URL("../../supabase/migrations/", import.meta.url);

describe("what the legal pages say about invoices", () => {
  it("keeps billing details and invoices out of AskOne's own database, as the privacy page says", () => {
    expect(privacy).toContain("AskOne's own database stores none of them");
    for (const name of readdirSync(migrations).filter(file => file.endsWith(".sql")))
      expect(readFileSync(new URL(name, migrations), "utf8"), name).not.toMatch(/billing_details|vat_id|buyer_name|invoice_number/i);
  });

  it("names every party an invoice reaches, and only Fakturownia as a processor among the new ones", () => {
    for (const party of ["Fakturownia", "VIES", "VAT White List", "KSeF", "Stripe"]) expect(privacy).toContain(party);
    expect(privacy).toContain("Fakturownia — issues and stores invoices");
    expect(privacy).toContain("are not our processors");
  });

  it("rests invoices on legal obligation and legitimate interest, never on consent", () => {
    const basis = privacy.match(/Invoices and billing details([\s\S]*?)None of this relies on your consent/)?.[1] ?? "";
    expect(basis).toContain("Art. 6(1)(c) GDPR");
    expect(basis).toContain("Art. 6(1)(f) GDPR");
    expect(basis).not.toMatch(/6\(1\)\(a\)/);
  });

  it("promises no deletion of an issued invoice, because nothing deletes one", () => {
    const kept = privacy.match(/Invoices, including the buyer details printed on them, are kept for([^.]*\.[^.]*\.)/)?.[1] ?? "";
    expect(kept).toContain("at least five years");
    expect(kept).not.toMatch(/deleted|removed|erased/);
    expect(privacy).toContain("We cannot delete an issued invoice on request");
  });

  it("tells a paying customer in the terms that an invoice follows every payment", () => {
    expect(terms).toContain("We issue an invoice for every payment");
    expect(terms).toContain("download it as a PDF");
  });

  // Both pages, not only privacy: 9210bdb fixed privacy and left the terms
  // promising moderators the PDFs (round 013-21, INTRODUCED Medium).
  it("says only administrators read billing details and invoices, on both legal pages, as the role table grants", () => {
    expect(privacy).toContain("Only the organization's administrators can read its billing details and download its invoices.");
    expect(terms).toContain("the organization's administrators can download it as a PDF");
    for (const [name, page] of [["privacy", privacy], ["terms", terms]]) expect(page, name).not.toMatch(/moderators?\b[^.]*\b(invoice|billing|PDF)/i);
    expect(PERMISSIONS_BY_ROLE.admin).toContain("billing:manage");
    for (const [role, permissions] of Object.entries(PERMISSIONS_BY_ROLE)) if (role !== "admin") expect(permissions.some(p => p.startsWith("billing:")), role).toBe(false);
  });
});
