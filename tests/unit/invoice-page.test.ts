import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
vi.mock("@/app/invoice-page-actions", () => ({ saveInvoiceBillingDetails: vi.fn(), askForInvoiceCorrection: vi.fn(), requestInvoiceNow: vi.fn(), loadOrganizationInvoicePage: vi.fn() }));
import { invoiceListItems } from "@/lib/invoices/page-model";
import { InvoiceList } from "@/components/screens/InvoiceList";
import { InvoiceBillingDetails } from "@/components/screens/InvoiceBillingDetails";
import { InvoiceCorrectionDialog } from "@/components/screens/InvoiceCorrectionDialog";
import { settleInvoicePage } from "@/components/screens/Invoices";
import type { InvoicePageState } from "@/app/invoice-page-actions";
import { sampleCustomer, emptyMockCustomer, MOCK_REFERENCE_TIME } from "@/lib/invoices/sample";
const seed = sampleCustomer(), now = new Date(MOCK_REFERENCE_TIME);
describe("a refused refresh or search keeps the page an admin may be editing", () => {
  // Round 013-13: v1 may answer 422 invalid_filter for a filter or a cursor it refuses. The page
  // replaced itself, so an open billing editor lost its typing, as an outage once did.
  const shown: InvoicePageState = { items: [], billing: seed.billing, canManage: true };
  it("keeps the page for an outage or a refused filter or cursor, and shows the error above it", () => {
    for (const next of [{ code: "unavailable", error: "Down" }, { error: "Unreachable" }, { code: "invalid_filter", error: "Check the search filters." }] as InvoicePageState[])
      expect(settleInvoicePage(shown, next)).toEqual({ ...shown, code: next.code, error: next.error });
  });
  it("replaces the page when access or the organization is lost, or nothing is shown yet", () => {
    for (const code of ["permission", "organization_changed", "origin"]) { const next = { code, error: "x" } as InvoicePageState; expect(settleInvoicePage(shown, next)).toBe(next); }
    const first = { code: "invalid_filter", error: "x" } as InvoicePageState; expect(settleInvoicePage({}, first)).toBe(first);
  });
});
describe("since contract 1.2.0 a correction may change anything printed", () => {
  // The owner, 2026-11-21, relayed with contract 1.2.0: the name, the address, the country and the
  // VAT ID may change, several at once; the issuer corrects the invoice, or corrects it to zero
  // and issues a new one. Which one is the issuer's rule alone, so the dialog predicts neither.
  const invoice = invoiceListItems(seed.documents, true, now, true).find(d => d.status === "issued" && d.kind === "invoice")!;
  const printed = (tax_id: string | null, country = invoice.buyer!.country) => ({ ...invoice, number: "PL/2026/1", buyer: { ...invoice.buyer!, tax_id, country } });
  type Details = NonNullable<typeof seed.billing.details>;
  const saved = (details: Partial<Details>, status: "valid" | "invalid" | "unavailable" | "not_applicable") =>
    ({ ...seed.billing, details: { ...seed.billing.details!, ...details }, vies: { status, checked_at: MOCK_REFERENCE_TIME } });
  const dialog = (item: typeof invoice, billing: typeof seed.billing) => renderToStaticMarkup(createElement(InvoiceCorrectionDialog, { item, billing, onClose: vi.fn(), onRequested: vi.fn() }));
  it("sends a changed, removed or added VAT ID and a country move, alone or together", () => {
    for (const [item, billing] of [
      [printed("PL7011027727"), saved({ tax_id: "DE123456789", country: "DE" }, "valid")],
      [printed("PL7011027727"), saved({ type: "person", tax_id: null }, "not_applicable")],
      [printed(null), saved({ tax_id: "PL7011027727" }, "valid")],
      [printed(null, "PL"), saved({ type: "person", tax_id: null, country: "DE" }, "not_applicable")],
    ] as const) {
      const markup = dialog(item, billing);
      expect(markup).toContain("Ask for correction");
      expect(markup).not.toMatch(/can&#x27;t change|issued again by us|mailto:|href="\/support"/);
    }
  });
  it("stops a saved VAT ID the check calls invalid, which would be left off the corrected invoice", () => {
    const markup = dialog(printed(null), saved({ tax_id: "DE000000000", country: "DE" }, "invalid"));
    expect(markup).not.toContain("Ask for correction");
    expect(markup).toContain("was not confirmed, so the corrected invoice would be issued without it");
    expect(markup).toContain(">Close<");
    // The issuer checks an `unavailable` one again at its run, so it does not stop.
    expect(dialog(printed(null), saved({ tax_id: "DE123456789", country: "DE" }, "unavailable"))).toContain("Ask for correction");
  });
});
describe("v1 invoice page claims", () => {
  it("shows paid pending dates honestly and undated requests without inventing a date", () => {
    const requested = { ...seed.documents[0], id: "doc_requested", payment_date: null, payment_ref: null, description: null, net: null, tax: null, gross: null };
    const markup = renderToStaticMarkup(createElement(InvoiceList, { items: invoiceListItems([...seed.documents, requested], true, now), canManage: true, onReload: vi.fn(), onCorrect: vi.fn() }));
    expect(markup).toContain("Invoice requested"); expect(markup).toContain("Being issued"); expect(markup).toContain("Paid 16 Nov 2026");
    expect(markup).toContain("The number and PDF appear once issued."); expect(markup).not.toContain("It appears here once");
    expect(markup).not.toContain(`/invoices/${requested.id}/pdf`); expect(markup).not.toContain(`/invoices/${seed.documents[0].id}/pdf`);
    expect(markup).toContain("Need it sooner?"); expect(markup).toContain("Issue now"); expect(markup).toContain("Missing an invoice?");
  });
  it("counts one document in the singular and says in plain words what Missing an invoice? does", () => {
    // 2026-11-17, the first real DEV invoice read "1 documents"; the owner could
    // not tell who "We'll ask" meant or how a payment goes missing from an invoice list.
    const issued = seed.documents.find(d => d.kind === "invoice" && d.status === "issued")!;
    const one = renderToStaticMarkup(createElement(InvoiceList, { items: invoiceListItems([issued], true, now), canManage: true, onReload: vi.fn() }));
    expect(one).toContain(">1 document<"); expect(one).not.toContain("1 documents");
    const two = renderToStaticMarkup(createElement(InvoiceList, { items: invoiceListItems([issued, { ...issued, id: "doc_second", number: "ASK/2026/11/099" }], true, now), canManage: true, onReload: vi.fn() }));
    expect(two).toContain(">2 documents<");
    expect(one).toContain("If you paid and the invoice isn&#x27;t in this list, ask for it here. After you ask, it&#x27;s listed as pending and gets its number and PDF once issued.");
    expect(one).not.toContain("appears in the list once");
    expect(one).not.toContain("We&#x27;ll ask for an invoice");
  });
  it("labels correction amounts as changes and keeps filtered corrections visible without their originals", () => {
    const corrections = seed.documents.filter(d => d.kind === "correction");
    const items = invoiceListItems(corrections, true, now); expect(items).toHaveLength(2);
    const markup = renderToStaticMarkup(createElement(InvoiceList, { items }));
    expect(markup).toContain("Change"); expect(markup).toContain("Amount"); expect(markup).not.toContain(">Total<"); expect(markup).toContain("$0.00"); expect(markup).toContain("-$60.27");
    expect(markup).toContain("Refund"); expect(markup).toContain("Buyer details corrected");
  });
  it("hides Correct without saved details, permits the inclusive last Warsaw day and keeps moderators read-only", () => {
    const original = { ...seed.documents.find(d => d.kind === "invoice" && d.status === "issued")!, correctable_until: "2026-11-16" };
    expect(invoiceListItems([original], true, new Date("2026-11-16T22:59:59Z"), true)[0]).toMatchObject({ canCorrect: true, correctionUnavailableReason: undefined });
    expect(invoiceListItems([original], true, new Date("2026-11-16T23:00:00Z"), true)[0]).toMatchObject({ canCorrect: false, correctionUnavailableReason: "window_ended" });
    expect(invoiceListItems([original], true, now, false)[0]).toMatchObject({ canCorrect: false, correctionUnavailableReason: "no_billing_details" });
    const markup = renderToStaticMarkup(createElement(InvoiceList, { items: invoiceListItems(seed.documents, false, now), canManage: false, onReload: vi.fn() }));
    expect(markup).toContain("Download"); expect(markup).not.toContain("Issue now"); expect(markup).not.toContain("Missing an invoice?"); expect(markup).not.toContain("Correct…");
  });
  it("puts the reason on the affected issued row and uses one pending chip even when a filter hides the correction", () => {
    const invoice = seed.documents.find(d => d.kind === "invoice" && d.status === "issued")!;
    const expired = { ...invoice, id: "doc_expired", number: "EXPIRED", correctable_until: "2026-02-12" };
    const refunded = { ...invoice, id: "doc_refunded", number: "REFUNDED", correctable_until: null };
    const correction = { ...seed.documents.find(d => d.kind === "correction")!, corrects: invoice.id, status: "pending" as const, number: null, issue_date: null };
    const documents = [expired, refunded, invoice, seed.documents[0]];
    const items = invoiceListItems(documents, true, now, true, [...documents, correction]);
    expect(items.map(i => i.correctionUnavailableReason)).toEqual(["window_ended", "nothing_left", "correction_pending", undefined]);
    expect(invoiceListItems([correction], true, now)[0].correctionUnavailableReason).toBeUndefined();
    const markup = renderToStaticMarkup(createElement(InvoiceList, { items, canManage: true, onCorrect: vi.fn() }));
    const rows = markup.split(/<div class="table__row[^"]*" role="row">/).slice(1);
    expect(rows.find(row => row.includes("EXPIRED"))).toContain("Corrections closed on 12 Feb 2026");
    expect(rows.find(row => row.includes("REFUNDED"))).toContain("Refunded, cancelled or replaced");
    expect(rows.find(row => row.includes(invoice.number!))).toContain("Correction being issued");
    expect(markup.match(/Correction being issued/g)).toHaveLength(1);
    expect(markup).not.toContain("Correct…");
  });
  it("puts one billing note above the table when missing details or editing hides eligible actions", () => {
    for (const [hasBillingDetails, editingBilling, note] of [
      [false, false, "Save billing details to ask for a correction."],
      [true, true, "Save or cancel your billing details to ask for a correction."],
    ] as const) {
      const items = invoiceListItems(seed.documents, true, now, hasBillingDetails);
      const markup = renderToStaticMarkup(createElement(InvoiceList, { items, canManage: true, editingBilling }));
      expect(markup.match(new RegExp(note, "g"))).toHaveLength(1);
      expect(markup.indexOf(note)).toBeLessThan(markup.indexOf('role="table"'));
      expect(markup).not.toContain("Correct…");
    }
  });
  it("distinguishes empty from filtered empty and accepts null billing/VIES", () => {
    expect(renderToStaticMarkup(createElement(InvoiceList, { items: [] }))).toContain("Invoices appear here after each payment.");
    expect(renderToStaticMarkup(createElement(InvoiceList, { items: [], filters: { number: "missing" }, onSearch: vi.fn() }))).toContain("No documents match");
    const panel = renderToStaticMarkup(createElement(InvoiceBillingDetails, { billing: emptyMockCustomer().billing, canManage: false, editing: false, onEditing: vi.fn(), onSaved: vi.fn(), onReload: vi.fn() })); expect(panel).toContain("No billing details saved yet.");
  });
  it("offers Correct only on an issued invoice and nests only corrections, whatever else v1 permits", () => {
    const at = new Date(MOCK_REFERENCE_TIME), seed = sampleCustomer(at), invoice = seed.documents.find(d => d.kind === "invoice" && d.status === "issued")!;
    const correction = { ...seed.documents.find(d => d.kind === "correction" && d.status === "issued")!, corrects: invoice.id, correctable_until: "2099-01-01" };
    const pending = { ...seed.documents.find(d => d.status === "pending" && d.kind === "invoice")!, correctable_until: "2099-01-01" };
    const stray = { ...invoice, id: "doc_stray_invoice", corrects: invoice.id, reason: "buyer" as const, correctable_until: "2099-01-01" };
    const items = invoiceListItems([invoice, correction, pending, stray], true, at, true);
    expect(items.find(i => i.id === pending.id)?.canCorrect).toBe(false);
    expect(items.find(i => i.id === correction.id)).toBeUndefined();
    expect(items.find(i => i.id === invoice.id)?.corrections.map(d => d.id)).toEqual([correction.id]);
    expect(items.find(i => i.id === stray.id)).toBeDefined();
  });
  it("labels a correction the issuer made outside the app, nested or standalone, without making the list unavailable", () => {
    // Contract v1.1.0, 2026-11-18: reason "other" is a correction uploaded by the issuer, such as the
    // cancelled VAT ID that the correction dialog sends to a person since L26.
    const invoice = seed.documents.find(d => d.kind === "invoice" && d.status === "issued")!;
    const other = { ...seed.documents.find(d => d.kind === "correction" && d.status === "issued")!, id: "doc_other", corrects: invoice.id, reason: "other" as const, net: -4900, tax: -1127, gross: -6027 };
    for (const items of [invoiceListItems([invoice, other], true, now), invoiceListItems([other], true, now)]) {
      const markup = renderToStaticMarkup(createElement(InvoiceList, { items, canManage: true, onReload: vi.fn() }));
      expect(markup).toContain("Corrected by us"); expect(markup).not.toContain("Buyer details corrected"); expect(markup).toContain("-$60.27");
    }
  });
  it("keeps the correction comparison buyer-only", () => {
    const item = invoiceListItems(seed.documents, true, now).find(d => d.status === "issued" && d.kind === "invoice")!;
    const markup = renderToStaticMarkup(createElement(InvoiceCorrectionDialog, { item, billing: seed.billing, onClose: vi.fn(), onRequested: vi.fn() }));
    expect(markup).toContain("listed as pending and gets its number and PDF once issued.");
    expect(markup).not.toContain("appears in the list once");
    expect(markup).toContain("Buyer as printed"); for (const claim of ["Same total", "nothing is charged", ">Net<", ">Total<"]) expect(markup).not.toContain(claim);
  });
});

describe("the VAT ID check's result names no register", () => {
  // Since contract 1.1.4 the service checks a buyer in Poland in the Ministry of Finance's White List and any
  // other EU VAT ID in VIES, and `vies.status` does not say which answered, so the screen
  // cannot either. The privacy page is where the registers are named.
  const billing = (status: "valid" | "invalid" | "unavailable" | "not_applicable") => ({ ...seed.billing, vies: { status, checked_at: MOCK_REFERENCE_TIME } });
  const view = (status: Parameters<typeof billing>[0], editing = false) =>
    renderToStaticMarkup(createElement(InvoiceBillingDetails, { billing: billing(status), canManage: true, editing, onEditing: vi.fn(), onSaved: vi.fn(), onReload: vi.fn() }));
  it("says what the check found in plain words, for every status", () => {
    expect(view("valid")).toContain("VAT ID confirmed.");
    expect(view("invalid")).toContain("VAT ID was not confirmed.");
    // Not "when it was saved": the issuer rechecks before every issue and correction and the
    // service stores that result, so a stored `unavailable` can be from its last run (round 013-24).
    expect(view("unavailable")).toContain("The VAT ID could not be checked.");
    expect(view("unavailable")).not.toContain("when it was saved");
    expect(view("not_applicable")).toContain("No VAT ID check applies to these details.");
    for (const status of ["valid", "invalid", "unavailable", "not_applicable"] as const) expect(view(status)).not.toContain("VIES");
  });
  it("tells an admin editing the details that EU VAT IDs are checked, without naming where", () => {
    const form = view("valid", true);
    expect(form).toContain("EU VAT IDs are checked when you save.");
    expect(form).not.toContain("VIES");
  });
});
