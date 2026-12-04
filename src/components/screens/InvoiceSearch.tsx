"use client";
import { useState } from "react";
import type { InvoiceFilters } from "@/lib/invoices/contract";
import { Btn, Cluster, FieldColumns, FieldGroup, FieldHint, FieldLine, FieldSelect, FilterDisclosure, Stack } from "@/components/kit";
export function InvoiceSearch({ filters, busy, onSearch }: { filters: InvoiceFilters; busy: boolean; onSearch: (filters: InvoiceFilters) => void }) {
  const [draft, setDraft] = useState(filters);
  const active = Object.values(filters).some(value => value !== undefined && value !== "");
  return <FilterDisclosure label="Search invoices" active={active}><form onSubmit={event => { event.preventDefault(); onSearch(draft); }}><Stack>
    <FieldColumns>
      <FieldGroup label="Document number"><FieldLine value={draft.number ?? ""} maxLength={64} disabled={busy} placeholder="Number or beginning of it" onChange={e => setDraft(d => ({ ...d, number: e.target.value || undefined }))} /></FieldGroup>
      <FieldGroup label="Document kind"><FieldSelect value={draft.kind ?? ""} disabled={busy} onChange={e => setDraft(d => ({ ...d, kind: e.target.value ? e.target.value as "invoice" | "correction" : undefined }))}><option value="">All documents</option><option value="invoice">Invoices</option><option value="correction">Corrections</option></FieldSelect></FieldGroup>
      <FieldGroup label="From date"><FieldLine type="date" value={draft.from ?? ""} disabled={busy} onChange={e => setDraft(d => ({ ...d, from: e.target.value || undefined }))} /></FieldGroup>
      <FieldGroup label="To date"><FieldLine type="date" value={draft.to ?? ""} disabled={busy} onChange={e => setDraft(d => ({ ...d, to: e.target.value || undefined }))} /></FieldGroup>
    </FieldColumns>
    <FieldHint>Dates use the issue date, or the payment date while an invoice is being issued.</FieldHint>
    <Cluster><Btn tap type="submit" variant="ghost" disabled={busy}>Search</Btn><Btn tap type="button" variant="ghost" disabled={busy} onClick={() => { setDraft({}); onSearch({}); }}>Clear search</Btn></Cluster>
  </Stack></form></FilterDisclosure>;
}
