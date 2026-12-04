import type { BillingDetails, Buyer, InvoiceDocument } from "./contract";
import { inCorrectionWindow } from "./calendar";
type CorrectionUnavailableReason = "correction_pending" | "nothing_left" | "window_ended" | "no_billing_details";
export type InvoiceListItem = InvoiceDocument & { canCorrect: boolean; correctionUnavailableReason?: CorrectionUnavailableReason; corrections: InvoiceDocument[] };
export function money(minor: number, currency: string) {
  const formatter = new Intl.NumberFormat("en-US", { style: "currency", currency });
  return formatter.format(minor / 10 ** formatter.resolvedOptions().maximumFractionDigits!);
}
export function invoiceDate(date: string) { return new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(new Date(`${date}T12:00:00Z`)); }
export function buyerAddress(details: BillingDetails) { return [details.address_line1, details.address_line2, [details.postal_code, details.city].filter(Boolean).join(" "), details.country].filter(Boolean).join(", "); }
export function invoiceListItems(documents: InvoiceDocument[], canManage: boolean, now = new Date(), hasBillingDetails = true, eligibilityDocuments = documents): InvoiceListItem[] {
  const parents = new Set(documents.filter(d => d.kind === "invoice").map(d => d.id));
  const correcting = (d: InvoiceDocument, id: string) => d.kind === "correction" && d.corrects === id;
  return documents.filter(d => d.kind === "invoice" || !parents.has(d.corrects!)).map(document => {
    const corrections = document.kind === "invoice" ? documents.filter(d => correcting(d, document.id)) : [];
    const manageableInvoice = canManage && document.kind === "invoice" && document.status === "issued";
    let correctionUnavailableReason: CorrectionUnavailableReason | undefined;
    if (manageableInvoice) {
      if (eligibilityDocuments.some(d => correcting(d, document.id) && d.status === "pending")) correctionUnavailableReason = "correction_pending";
      else if (document.correctable_until === null) correctionUnavailableReason = "nothing_left";
      else if (!inCorrectionWindow(document.correctable_until, now)) correctionUnavailableReason = "window_ended";
      else if (!hasBillingDetails) correctionUnavailableReason = "no_billing_details";
    }
    return { ...document, corrections, canCorrect: manageableInvoice && !correctionUnavailableReason, correctionUnavailableReason };
  });
}
// v1.1.0: "other" is a correction the issuer made by hand, outside any app
// (a cancelled VAT ID, for one). The issuer is us, so the row says so and no more.
export function correctionReason(reason: InvoiceDocument["reason"]) {
  return reason === "refund" ? "Refund" : reason === "buyer" ? "Buyer details corrected" : "Corrected by us";
}
export function invoicePdfHref(id: string) { return `/invoices/${encodeURIComponent(id)}/pdf`; }
