"use client";
import { useId, useState, useTransition } from "react";
import { BadgeCheck, CircleX, Clock, Pencil } from "lucide-react";
import { saveInvoiceBillingDetails, type BillingState } from "@/app/invoice-page-actions";
import { attempt } from "@/lib/action-call";
import { BILLING_COUNTRIES } from "@/lib/invoices/countries";
import { buyerAddress } from "@/lib/invoices/page-model";
import { useInvoiceOrganization } from "./InvoiceOrganization";
import type { BillingDetails, BillingResponse } from "@/lib/invoices/contract";
import { Btn, Cluster, FieldError, FieldGroup, FieldHint, FieldLine, FieldSelect, Icon, PanelNote, PanelRows, ProfileSection, RadioChoice, RadioChoices, Stack } from "@/components/kit";

// Since contract 1.1.4 the service checks a buyer in Poland in the Ministry of Finance's White List and any other
// EU VAT ID in VIES; `vies.status` does not say which answered, so the screen names neither.
export function ViesMessage({ vies }: { vies: BillingResponse["vies"] }) {
  if (!vies) return null;
  const text = { valid: "VAT ID confirmed.", invalid: "VAT ID was not confirmed.", unavailable: "The VAT ID could not be checked.", not_applicable: "No VAT ID check applies to these details." }[vies.status];
  return <PanelNote>{vies.status !== "not_applicable" && <Icon glyph={vies.status === "valid" ? BadgeCheck : vies.status === "invalid" ? CircleX : Clock} />} {text}</PanelNote>;
}
type Props = { billing: BillingResponse; canManage: boolean; onSaved: (billing: BillingResponse) => void; editing: boolean; onEditing: (editing: boolean) => void; onReload: () => void };
export function InvoiceBillingDetails({ billing, canManage, onSaved, editing, onEditing, onReload }: Props) {
  const d = billing.details;
  const [saved, setSaved] = useState(false);
  return <ProfileSection label="Billing details">{editing && canManage ? <BillingForm billing={billing} onCancel={() => onEditing(false)} onReload={onReload}
      onSaved={next => { setSaved(true); onEditing(false); onSaved(next); }} />
      : <Stack>{d ? <PanelRows rows={[
        { label: "Invoices go to", value: d.name }, { label: "Buyer type", value: d.type === "company" ? "Company" : "Individual" },
        { label: "Address", value: buyerAddress(d) }, { label: "VAT ID", value: d.tax_id ?? "None" },
      ]} /> : <PanelNote>No billing details saved yet.</PanelNote>}
        <ViesMessage vies={billing.vies} />
        {saved && <p role="status">Billing details saved.</p>}
        <PanelNote>{d ? "Changes apply from the next invoice." : "Saved details apply from the next invoice."} {!canManage ? "An admin who manages billing can ask for a buyer correction."
          : d ? "To change the buyer on an existing invoice, choose Correct beside it." : "Once they are saved, Correct beside an invoice changes its buyer."}</PanelNote>
        {canManage && <Cluster><Btn tap type="button" variant="ghost" onClick={() => { setSaved(false); onEditing(true); }}><Icon glyph={Pencil} />Edit</Btn></Cluster>}
      </Stack>}
  </ProfileSection>;
}
function BillingForm({ billing, onCancel, onSaved, onReload }: { billing: BillingResponse; onCancel: () => void; onSaved: (billing: BillingResponse) => void; onReload: () => void }) {
  const [draft, setDraft] = useState<BillingDetails>(() => billing.details ?? { type: "company", name: "", address_line1: "", address_line2: null, postal_code: "", city: "", country: "", tax_id: null });
  // The draft, the version it was read at and the organization it belongs to
  // are one set: a page refresh while editing must not move the version under
  // an older draft, or the service's If-Match check would pass and overwrite
  // another admin's save.
  const organization = useInvoiceOrganization();
  const [bound] = useState(() => ({ version: billing.version, organization }));
  const [state, setState] = useState<BillingState>({});
  const stale = state.code === "version_conflict" || state.code === "organization_changed";
  const [busy, start] = useTransition();
  const uid = useId();
  const names = new Intl.DisplayNames(["en"], { type: "region" });
  const countries = BILLING_COUNTRIES.map(c => [c, names.of(c) ?? c]).sort((a, b) => a[1].localeCompare(b[1]));
  const change = (key: keyof BillingDetails, value: string | null) => { setDraft(d => ({ ...d, [key]: value })); setState({}); };
  const field = (label: string, key: keyof BillingDetails, maxLength: number, autoComplete: string, required = true) => <FieldGroup label={label} labelId={`${uid}-${key}-label`}>
    <FieldLine value={draft[key] ?? ""} onChange={e => change(key, e.target.value || (required ? "" : null))} maxLength={maxLength} autoComplete={autoComplete} required={required} disabled={busy}
      aria-invalid={!!state.fields?.[key]} aria-labelledby={`${uid}-${key}-label`} aria-describedby={`${uid}-${key}-error`} />
    <span id={`${uid}-${key}-error`}>{state.fields?.[key] && <FieldError>{state.fields[key]}</FieldError>}</span>
  </FieldGroup>;
  return <form onSubmit={event => {
    event.preventDefault(); if (busy) return;
    start(async () => {
      const result = await attempt(() => saveInvoiceBillingDetails({ details: draft, ...bound }));
      setState(result);
      if ("saved" in result && result.saved && result.billing) onSaved(result.billing);
    });
  }}><Stack>
    <RadioChoices legend="Who the invoices are for">
      <RadioChoice name={`${uid}-type`} value="person" title="Individual" hint="Invoices show your name and address." checked={draft.type === "person"} disabled={busy} onChange={() => change("type", "person")} />
      <RadioChoice name={`${uid}-type`} value="company" title="Company" hint="Invoices show your company's billing details." checked={draft.type === "company"} disabled={busy} onChange={() => change("type", "company")} />
    </RadioChoices>
    {field(draft.type === "company" ? "Company name" : "Full name", "name", 200, draft.type === "company" ? "organization" : "name")}
    {field("VAT ID (optional)", "tax_id", 32, "off", false)}
    <FieldHint>EU VAT IDs are checked when you save.</FieldHint>
    {field("Address", "address_line1", 200, "address-line1")}
    {field("Address line 2 (optional)", "address_line2", 200, "address-line2", false)}
    {field("Postal code", "postal_code", 20, "postal-code")}
    {field("City", "city", 100, "address-level2")}
    <FieldGroup label="Country" labelId={`${uid}-country-label`}><FieldSelect value={draft.country} onChange={e => change("country", e.target.value)} autoComplete="country" required disabled={busy}
      aria-invalid={!!state.fields?.country} aria-labelledby={`${uid}-country-label`} aria-describedby={`${uid}-country-error`}>
      <option value="">Choose a country</option>{countries.map(([code, name]) => <option key={code} value={code}>{name}</option>)}</FieldSelect>
      <span id={`${uid}-country-error`}>{state.fields?.country && <FieldError>{state.fields.country}</FieldError>}</span>
    </FieldGroup>
    {state.error && <p role="alert" tabIndex={-1} ref={element => element?.focus()}><FieldError>{state.error}</FieldError></p>}
    {stale && <Cluster><Btn tap variant="ghost" type="button" disabled={busy} onClick={onReload}>Reload billing details</Btn></Cluster>}
    <Cluster><Btn tap variant="primary" type="submit" disabled={busy || stale}>{busy ? "Saving…" : "Save details"}</Btn><Btn tap variant="ghost" type="button" disabled={busy} onClick={onCancel}>Cancel</Btn></Cluster>
  </Stack></form>;
}
