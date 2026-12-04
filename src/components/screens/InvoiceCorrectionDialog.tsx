"use client";
import { useId, useState, useTransition } from "react";
import { Check } from "lucide-react";
import { askForInvoiceCorrection, type CorrectionState } from "@/app/invoice-page-actions";
import { useInvoiceOrganization } from "./InvoiceOrganization";
import { invoiceDate, type InvoiceListItem } from "@/lib/invoices/page-model";
import { attemptInvoiceRequest } from "@/lib/invoices/request-ids";
import type { BillingResponse, Buyer } from "@/lib/invoices/contract";
import { Btn, Cluster, Compare, CompareColumn, CompareLine, FieldError, Icon, Label, Overlay, PanelNote, Stack } from "@/components/kit";


export function InvoiceCorrectionDialog({ item, billing, onClose, onRequested }: { item: InvoiceListItem; billing: BillingResponse; onClose: () => void; onRequested: () => void }) {
  const [state, setState] = useState<CorrectionState>({});
  const [busy, start] = useTransition();
  const id = useId(), details = billing.details, organization = useInvoiceOrganization();
  // Contract 1.2.0: a correction may change anything printed, and the issuer decides between a
  // plain correction and a correction to zero plus a new invoice; AskOne predicts neither. One
  // stop stays: a saved VAT ID the check calls `invalid` is not printed, so the buyer would be
  // booked as a consumer, the opposite of what they asked. `unavailable` is checked again at
  // the issuer's run, so it does not stop.
  const invalidTaxId = !!details?.tax_id && billing.vies?.status === "invalid";
  function request() {
    if (busy || invalidTaxId) return;
    start(async () => {
      const result = await attemptInvoiceRequest(organization, ["correction", item.id], request_id => askForInvoiceCorrection({ organization, documentId: item.id, request_id }));
      setState(result);
      if (result.document) onRequested();
    });
  }
  const success = !!state.document, refused = invalidTaxId || ["not_correctable", "correction_pending", "permission", "not_found", "nothing_to_correct", "correction_limit", "organization_changed"].includes(state.code ?? "");
  return <Overlay presentation="dialog" open wide label={success ? "Correction requested" : `Correct ${item.number}?`}
    title={<Label bright>{success ? "Correction requested" : `Correct ${item.number}?`}</Label>} describedBy={`${id}-summary`}
    // Keep the decision visible until the service's write has settled.
    undismissable={busy} closeDisabled={busy} onClose={onClose}>
    <Stack>{success ? <>
      <p id={`${id}-summary`} role="status"><Icon glyph={Check} /> Correction requested for {item.number}. It&apos;s listed as pending and gets its number and PDF once issued.</p>
      <PanelNote>Refresh invoices to check its progress.</PanelNote>
      <Cluster><Btn tap variant="ghost" type="button" data-overlay-autofocus onClick={onClose}>Done</Btn></Cluster>
    </> : <>
      <PanelNote id={`${id}-summary`}>The correction uses your current billing details. After you ask, it&apos;s listed as pending and gets its number and PDF once issued.</PanelNote>
      <Compare><CorrectionSide value={item.buyer} title="Buyer as printed" /><CorrectionSide value={details ? { name: details.name, country: details.country, tax_id: details.tax_id } : null} title="Current billing details" after /></Compare>
      {item.correctable_until && <PanelNote>You can ask up to and including {invoiceDate(item.correctable_until)} (Warsaw time).</PanelNote>}
      {!details && <PanelNote>Save your billing details before asking for a correction.</PanelNote>}
      {invalidTaxId && <PanelNote>The VAT ID in your billing details was not confirmed, so the corrected invoice would be issued without it. Check the number or remove it under Billing details first.</PanelNote>}
      {state.error && <p role="alert"><FieldError>{state.error}</FieldError></p>}
      <Cluster>{!refused && details && <Btn tap type="button" variant="primary" disabled={busy} onClick={request}>{busy ? "Asking…" : state.error ? "Retry correction" : "Ask for correction"}</Btn>}
        <Btn tap type="button" variant="ghost" disabled={busy} data-overlay-autofocus onClick={onClose}>{refused ? "Close" : "Cancel"}</Btn></Cluster>
    </>}</Stack>
  </Overlay>;
}
function CorrectionSide({ value, title, after }: { value: Buyer | null; title: string; after?: boolean }) {
  return <CompareColumn after={after} head={<Label bright>{title}</Label>}>{value ? <>
    <CompareLine label="Name">{value.name}</CompareLine><CompareLine label="Country">{value.country}</CompareLine><CompareLine label="VAT ID">{value.tax_id || "None"}</CompareLine>
  </> : <PanelNote>No billing details saved yet.</PanelNote>}</CompareColumn>;
}
