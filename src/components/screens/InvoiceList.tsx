"use client";
import { FileDown, FilePenLine, Clock, Check } from "lucide-react";
import { Btn, Chip, Cluster, Empty, EmptyBody, EmptyTitle, Icon, InvoiceRow, InvoiceTable, MonoAction, PanelCount, PanelNote, ProfileSection, Stack, TableMeta } from "@/components/kit";
import { pluralLabel } from "@/lib/format";
import { correctionReason, invoiceDate, invoicePdfHref, money, type InvoiceListItem } from "@/lib/invoices/page-model";
import type { InvoiceDocument, InvoiceFilters } from "@/lib/invoices/contract";
import { InvoiceRequest } from "./InvoiceRequest";
import { InvoiceSearch } from "./InvoiceSearch";
type Props = { items: InvoiceListItem[]; onCorrect?: (item: InvoiceListItem) => void; canManage?: boolean; editingBilling?: boolean; filters?: InvoiceFilters; busy?: boolean; onSearch?: (filters: InvoiceFilters) => void; onReload?: () => void; onRefresh?: () => void };
export function InvoiceList({ items, onCorrect, canManage = false, editingBilling = false, filters = {}, busy = false, onSearch, onReload, onRefresh }: Props) {
  const filtered = Object.values(filters).some(Boolean);
  const count = items.reduce((total, item) => total + 1 + item.corrections.length, 0);
  const correctionNote = items.some(item => item.correctionUnavailableReason === "no_billing_details") ? "Save billing details to ask for a correction."
    : editingBilling && items.some(item => item.canCorrect) ? "Save or cancel your billing details to ask for a correction." : null;
  // The page is titled Invoices, so the list is Documents: it holds corrections too.
  return <ProfileSection wide label="Documents" aside={<>{items.length > 0 && <PanelCount>{count} {pluralLabel(count, "document")}</PanelCount>}
    {onRefresh && <Btn tap type="button" variant="ghost" disabled={busy} onClick={onRefresh}>{busy ? "Refreshing…" : "Refresh invoices"}</Btn>}</>}>
    {onSearch && <InvoiceSearch key={JSON.stringify(filters)} filters={filters} busy={busy} onSearch={onSearch} />}
    {canManage && correctionNote && <PanelNote>{correctionNote}</PanelNote>}
    <div className="profile-card">{items.length === 0 ? <Empty><EmptyTitle small>{filtered ? "No documents match" : "No invoices yet"}</EmptyTitle><EmptyBody small>{filtered ? "Try another number or date range." : "Invoices appear here after each payment."}</EmptyBody>
      {filtered && onSearch && <Cluster><Btn tap type="button" variant="ghost" onClick={() => onSearch({})}>Clear search</Btn></Cluster>}</Empty>
      : <InvoiceTable>{items.map(item => <InvoiceRows key={item.id} item={item} onCorrect={onCorrect} canManage={canManage} onReload={onReload} />)}</InvoiceTable>}</div>
    {canManage && onReload && <InvoiceRequest onReload={onReload} />}
  </ProfileSection>;
}
function Pdf({ document }: { document: InvoiceDocument }) {
  return document.status === "issued" ? <MonoAction btn href={invoicePdfHref(document.id)} aria-label={`Download ${document.number} PDF`}><Icon glyph={FileDown} />PDF</MonoAction> : null;
}
function DocumentDate({ document }: { document: InvoiceDocument }) {
  return document.status === "issued" && document.issue_date ? invoiceDate(document.issue_date) : document.payment_date ? `Paid ${invoiceDate(document.payment_date)}` : "—";
}
function Amount({ document }: { document: InvoiceDocument }) {
  return <Stack gap="var(--s-2)"><span>{document.gross === null ? "—" : money(document.gross, document.currency)}</span>{document.kind === "correction" && document.gross !== null && <TableMeta>Change</TableMeta>}</Stack>;
}
function Pending({ document }: { document: InvoiceDocument }) {
  return <Stack gap="var(--s-2)"><Cluster><Chip><Icon glyph={Clock} size={12} />{document.kind === "invoice" && !document.payment_date ? "Invoice requested" : "Being issued"}</Chip></Cluster><TableMeta>The number and PDF appear once issued.</TableMeta></Stack>;
}
function InvoiceRows({ item, onCorrect, canManage, onReload }: { item: InvoiceListItem; onCorrect?: (item: InvoiceListItem) => void; canManage: boolean; onReload?: () => void }) {
  const pending = item.correctionUnavailableReason === "correction_pending" || item.corrections.some(d => d.status === "pending");
  return <>
    <InvoiceRow correction={item.kind === "correction"} date={<DocumentDate document={item} />} amount={<Amount document={item} />}
      document={<>{item.status === "pending" ? <Pending document={item} /> : <span>{item.number}</span>}
        {item.description && item.kind === "invoice" && <TableMeta>{item.description}</TableMeta>}
        {item.kind === "correction" && <TableMeta>{correctionReason(item.reason)} · Corrects another invoice</TableMeta>}
        {item.status === "issued" && <Cluster><Chip><Icon glyph={pending ? Clock : item.kind === "correction" || item.corrections.length ? FilePenLine : Check} size={12} />{item.kind === "correction" ? "Correction" : pending ? "Correction being issued" : item.corrections.length ? "Corrected" : "Issued"}</Chip></Cluster>}
        {item.correctionUnavailableReason === "window_ended" && item.correctable_until && <TableMeta>Corrections closed on {invoiceDate(item.correctable_until)}</TableMeta>}
        {item.correctionUnavailableReason === "nothing_left" && <TableMeta>Refunded, cancelled or replaced</TableMeta>}
      </>}
      actions={<Stack gap="var(--s-2)"><Cluster><Pdf document={item} />{item.canCorrect && onCorrect && <MonoAction type="button" btn onClick={() => onCorrect(item)} aria-label={`Correct ${item.number}`}>Correct…</MonoAction>}</Cluster>
        {canManage && item.kind === "invoice" && item.status === "pending" && item.payment_ref !== null && onReload && <InvoiceRequest paymentRef={item.payment_ref} onReload={onReload} />}</Stack>} />
    {item.corrections.map(document => <InvoiceRow key={document.id} correction date={<DocumentDate document={document} />} amount={<Amount document={document} />}
      document={<Stack gap="var(--s-2)">{document.status === "pending" ? <Pending document={document} /> : <span>{document.number}</span>}
        <TableMeta>{correctionReason(document.reason)} · Corrects {item.number ?? "invoice"}</TableMeta></Stack>}
      actions={<Cluster><Pdf document={document} /></Cluster>} />)}
  </>;
}
