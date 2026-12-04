"use client";
import { useState, useTransition } from "react";
import { requestInvoiceNow, type CorrectionState } from "@/app/invoice-page-actions";
import { attemptInvoiceRequest } from "@/lib/invoices/request-ids";
import { Btn, Cluster, FieldError, PanelNote, Stack } from "@/components/kit";
import { useInvoiceOrganization } from "./InvoiceOrganization";
export function InvoiceRequest({ paymentRef, onReload }: { paymentRef?: string; onReload: () => void }) {
  const organization = useInvoiceOrganization();
  const [state, setState] = useState<CorrectionState>({});
  const [busy, start] = useTransition();
  const refused = state.code === "already_invoiced" || state.code === "request_open" || state.code === "organization_changed";
  return <Stack gap="var(--s-2)">
    {!state.document && !refused && <Cluster>{paymentRef !== undefined && <PanelNote>Need it sooner?</PanelNote>}
      <Btn tap type="button" variant="ghost" disabled={busy} onClick={() => start(async () => {
        const result = await attemptInvoiceRequest(organization, ["invoice", paymentRef], request_id => requestInvoiceNow({ organization, request_id, ...(paymentRef === undefined ? {} : { payment_ref: paymentRef }) }));
        setState(result);
        if (result.document) onReload();
      })}>{busy ? "Asking…" : state.error ? "Retry request" : paymentRef === undefined ? "Missing an invoice?" : "Issue now"}</Btn></Cluster>}
    {paymentRef === undefined && !state.document && <PanelNote>If you paid and the invoice isn&apos;t in this list, ask for it here. After you ask, it&apos;s listed as pending and gets its number and PDF once issued.</PanelNote>}
    {state.document && <p role="status">Request sent. The invoice is listed as pending and gets its number and PDF once issued.</p>}
    {state.error && <p role="alert"><FieldError>{state.error}</FieldError></p>}
    {refused && <Cluster><Btn tap type="button" variant="ghost" aria-label="Reload invoices" onClick={() => { setState({}); onReload(); }}>Reload</Btn></Cluster>}
  </Stack>;
}
