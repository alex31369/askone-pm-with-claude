"use client";
import { useEffect, useRef, useState } from "react";
import { loadOrganizationInvoicePage, type InvoicePageState } from "@/app/invoice-page-actions";
import { attempt } from "@/lib/action-call";
import { Btn, Cluster, FieldError, PanelNote, ProfilePage, ProfileSection, Stack } from "@/components/kit";
import type { InvoiceListItem } from "@/lib/invoices/page-model";
import type { InvoiceFilters } from "@/lib/invoices/contract";
import { InvoiceBillingDetails } from "./InvoiceBillingDetails";
import { InvoiceCorrectionDialog } from "./InvoiceCorrectionDialog";
import { InvoiceList } from "./InvoiceList";
import { InvoiceOrganization } from "./InvoiceOrganization";
// A refresh or search that meets an unavailable service, or a filter or cursor
// the service refuses (v1's 422 invalid_filter), keeps the page it already shows,
// so an open billing editor keeps its draft; the error shows above it (an
// unreachable action is an outage too). Any other refusal (permission, a lost
// organization) replaces the page.
export function settleInvoicePage(current: InvoicePageState, next: InvoicePageState): InvoicePageState {
  const recoverable = !next.items && (next.code === "unavailable" || next.code === undefined || next.code === "invalid_filter");
  return current.items && recoverable ? { ...current, error: next.error, code: next.code } : next;
}
export function OrganizationInvoices() {
  const [state, setState] = useState<InvoicePageState>({});
  const [filters, setFilters] = useState<InvoiceFilters>({});
  const [editing, setEditing] = useState(false);
  const [selected, setSelected] = useState<InvoiceListItem>();
  const [busy, setBusy] = useState(false);
  const lastRequest = useRef<{ query: InvoiceFilters; closeEditor: boolean } | undefined>(undefined);
  async function load(query = filters, closeEditor = false) {
    const requested = { query, closeEditor };
    lastRequest.current = requested;
    setBusy(true);
    const next: InvoicePageState = await attempt(() => loadOrganizationInvoicePage(query));
    if (lastRequest.current !== requested) return;
    setState(current => settleInvoicePage(current, next));
    if (next.items) {
      setFilters(query);
      if (requested.closeEditor) setEditing(false);
    }
    setBusy(false);
  }
  function editBilling(next: boolean) {
    // A reload from an earlier edit must not close a newly opened draft.
    if (lastRequest.current) lastRequest.current.closeEditor = false;
    setEditing(next);
  }
  function search(query: InvoiceFilters) { void load(query); }
  useEffect(() => { void load({}); }, []);
  const notes = !!state.items && state.sample;
  return <InvoiceOrganization.Provider value={state.organization}><ProfilePage title="Invoices" intro={(state.error || notes) && <>
    {state.error && <Stack gap="var(--s-3)"><p role="alert"><FieldError>{state.error}</FieldError></p><Cluster>
      <Btn tap type="button" variant="ghost" disabled={busy} onClick={() => load(lastRequest.current?.query, lastRequest.current?.closeEditor)}>Try again</Btn>
      {Object.values(filters).some(Boolean) && <Btn tap type="button" variant="ghost" disabled={busy} onClick={() => search({})}>Clear search</Btn>}
    </Cluster></Stack>}
    {state.items && state.sample && <PanelNote>Sample documents. Changes reset when the development server restarts.</PanelNote>}
  </>}>
    {!state.items && !state.error && <><InvoiceLoading label="Billing details" /><InvoiceLoading wide label="Documents" /></>}
    {state.items && <>
      {state.billing && <InvoiceBillingDetails billing={state.billing} canManage={!!state.canManage} editing={editing} onEditing={editBilling}
        onSaved={billing => { setState(s => ({ ...s, billing })); void load(); }} onReload={() => load(filters, true)} />}
      <InvoiceList items={state.items} canManage={!!state.canManage} editingBilling={editing} filters={filters} busy={busy} onSearch={search} onReload={() => load()} onRefresh={() => load()} onCorrect={state.canManage && !editing ? setSelected : undefined} />
    </>}
    {selected && state.billing && <InvoiceCorrectionDialog item={selected} billing={state.billing} onClose={() => setSelected(undefined)} onRequested={() => load()} />}
  </ProfilePage></InvoiceOrganization.Provider>;
}
function InvoiceLoading({ label, wide }: { label: string; wide?: boolean }) { return <ProfileSection label={label} wide={wide}><p role="status">Loading…</p></ProfileSection>; }
