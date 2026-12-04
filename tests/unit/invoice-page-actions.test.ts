import { beforeEach, describe, expect, it, vi } from "vitest";
const mock = vi.hoisted(() => ({ current: vi.fn(), origin: vi.fn(), service: null as unknown }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/rooms", () => ({ currentWorkspace: mock.current }));
vi.mock("@/lib/request", () => ({ assertSameOrigin: mock.origin, CrossOrigin: class CrossOrigin extends Error {} }));
vi.mock("@/lib/env", () => ({ env: () => ({ INVOICE_SERVICE_URL: "mock" }) }));
vi.mock("@/lib/invoices/service", async original => ({ ...await original<object>(), invoiceService: async () => mock.service }));
import { loadOrganizationInvoicePage, saveInvoiceBillingDetails, askForInvoiceCorrection, requestInvoiceNow } from "@/app/invoice-page-actions";
import { GET } from "@/app/invoices/[documentId]/pdf/route";
import { createMockInvoiceService } from "@/lib/invoices/mock";
import { InvoiceConflict, InvoiceNotFound, InvoiceUnavailable, InvoiceValidation } from "@/lib/invoices/service";
import { MOCK_REFERENCE_TIME, sampleCustomer } from "@/lib/invoices/sample";
const seed = sampleCustomer(), issued = seed.documents.find(d => d.status === "issued" && d.kind === "invoice")!;
const caller = { userId: "user_admin", orgId: "org_a", orgRole: "org:admin" }, workspace = { id: "workspace_a", kind: "organization", clerk_org_id: "org_a" };
const key = "00000000-0000-4000-8000-000000000001", bound = { organization: "org_a" }, correction = { ...bound, documentId: issued.id, request_id: key };
let service: ReturnType<typeof createMockInvoiceService>;
const pdf = (id: string) => GET(new Request(`http://localhost/invoices/${id}/pdf`), { params: Promise.resolve({ documentId: id }) });
beforeEach(() => {
  vi.clearAllMocks(); mock.current.mockResolvedValue({ workspace, caller }); mock.origin.mockResolvedValue(undefined);
  service = createMockInvoiceService({ customers: { org_a: seed, org_b: { ...seed, documents: [{ ...issued, id: "doc_foreign" }] } }, now: () => new Date(MOCK_REFERENCE_TIME) }); mock.service = service;
});
describe("v1 invoice actions", () => {
  it.each([{ from: "not-a-date" }, { number: 42 }, { kind: "receipt" }, null])("reports a malformed search as invalid_filter without reaching the service: %j", async filters => {
    const read = vi.spyOn(service, "listDocuments"), billing = vi.spyOn(service, "getBillingDetails");
    expect(await loadOrganizationInvoicePage(filters)).toMatchObject({ code: "invalid_filter", error: "Check the search filters." });
    expect(read).not.toHaveBeenCalled();
    expect(billing).not.toHaveBeenCalled();
  });
  it("drops all empty filter values before listing or checking search eligibility", async () => {
    const read = vi.spyOn(service, "listDocuments");
    expect(await loadOrganizationInvoicePage({ number: "", from: "", to: "", kind: "" })).toMatchObject({ items: expect.any(Array) });
    expect(read).toHaveBeenCalledExactlyOnceWith("org_a", {});
    read.mockClear();
    expect(await loadOrganizationInvoicePage({ number: "", from: "", kind: "invoice" })).toMatchObject({ items: expect.any(Array) });
    expect(read.mock.calls).toEqual([["org_a", { kind: "invoice" }], ["org_a", {}]]);
  });
  it("derives every customer's identity from the workspace, including filter and issue-now calls", async () => {
    const read = vi.spyOn(service, "listDocuments"), write = vi.spyOn(service, "saveBillingDetails"), ask = vi.spyOn(service, "requestBuyerCorrection"), expedite = vi.spyOn(service, "requestInvoiceNow");
    expect(await loadOrganizationInvoicePage({ customer: "org_b", kind: "invoice" })).toMatchObject({ canManage: true, items: expect.any(Array), billing: seed.billing });
    expect(read).toHaveBeenCalledWith("org_a", { kind: "invoice" });
    expect(await saveInvoiceBillingDetails({ ...bound, details: seed.billing.details, version: seed.billing.version, customer: "org_b" })).toMatchObject({ saved: true });
    expect(write).toHaveBeenCalledWith("org_a", seed.billing.details, seed.billing.version);
    expect(await askForInvoiceCorrection({ ...correction, customer: "org_b" })).toMatchObject({ document: { status: "pending" } }); expect(ask).toHaveBeenCalledWith("org_a", issued.id, key);
    expect(await requestInvoiceNow({ ...bound, request_id: "00000000-0000-4000-8000-000000000002", payment_ref: seed.documents[0].payment_ref, customer: "org_b" })).toMatchObject({ document: { id: seed.documents[0].id } });
    expect(expedite).toHaveBeenCalledWith("org_a", "00000000-0000-4000-8000-000000000002", seed.documents[0].payment_ref); expect(mock.origin).toHaveBeenCalledTimes(3);
  });
  // Admins only (owner, 2026-11-18: "only admins can see and read billing").
  it("refuses a moderator the list, the PDF and all three writes, and never reaches the service", async () => {
    mock.current.mockResolvedValue({ workspace, caller: { ...caller, orgRole: "org:moderator" } });
    const read = vi.spyOn(service, "listDocuments"), bytes = vi.spyOn(service, "getDocumentPdf");
    expect(await loadOrganizationInvoicePage({ kind: "correction" })).toMatchObject({ code: "permission" });
    expect((await pdf(issued.id)).status).toBe(404);
    expect(read).not.toHaveBeenCalled(); expect(bytes).not.toHaveBeenCalled();
    for (const call of [() => saveInvoiceBillingDetails({ ...bound, details: seed.billing.details, version: "v1" }), () => askForInvoiceCorrection(correction), () => requestInvoiceNow({ ...bound, request_id: key })]) expect(await call()).toMatchObject({ code: "permission" });
  });
  it.each([null, { workspace, caller: { ...caller, orgId: "org_b" } }, { workspace, caller: { ...caller, orgRole: "unknown" } }, { workspace: { ...workspace, kind: "zoom" }, caller }])("refuses every entry point without an owning verified session", async current => {
    mock.current.mockResolvedValue(current);
    const read = vi.spyOn(service, "listDocuments"); expect(await loadOrganizationInvoicePage()).toMatchObject({ code: "permission" });
    expect(await saveInvoiceBillingDetails({ ...bound, details: seed.billing.details, version: "v1" })).toMatchObject({ code: "permission" }); expect(await askForInvoiceCorrection(correction)).toMatchObject({ code: "permission" }); expect(await requestInvoiceNow({ ...bound, request_id: key })).toMatchObject({ code: "permission" });
    expect((await pdf(issued.id)).status).toBe(404); expect(read).not.toHaveBeenCalled();
  });
  it("keeps the unknown-customer 200 empty state, null version create, and hides Correct without details", async () => {
    mock.current.mockResolvedValue({ workspace: { ...workspace, clerk_org_id: "org_new" }, caller: { ...caller, orgId: "org_new" } });
    expect(await loadOrganizationInvoicePage()).toMatchObject({ items: [], billing: { details: null, vies: null, version: null, updated_at: null } });
    expect(await saveInvoiceBillingDetails({ organization: "org_new", details: seed.billing.details, version: null })).toMatchObject({ saved: true });
    vi.spyOn(service, "getBillingDetails").mockResolvedValue({ details: null, vies: null, version: null, updated_at: null });
    mock.current.mockResolvedValue({ workspace, caller }); expect((await loadOrganizationInvoicePage()).items!.every(i => !i.canCorrect)).toBe(true);
  });
  it("does not expose Correct when search hides an existing pending correction", async () => {
    await service.requestBuyerCorrection("org_a", issued.id, key);
    const result = await loadOrganizationInvoicePage({ kind: "invoice" });
    expect(result.items!.find(d => d.id === issued.id)).toMatchObject({ canCorrect: false, correctionUnavailableReason: "correction_pending", corrections: [] });
  });
  it("does not turn a service 404 into an empty state and maps every conflict plus unknown field codes safely", async () => {
    vi.spyOn(service, "getBillingDetails").mockRejectedValueOnce(new InvoiceNotFound());
    expect(await loadOrganizationInvoicePage()).toMatchObject({ code: "not_found" });
    const ask = vi.spyOn(service, "requestInvoiceNow");
    for (const code of ["already_invoiced", "request_open", "nothing_to_correct", "not_correctable"] as const) { ask.mockRejectedValueOnce(new InvoiceConflict(code)); expect(await requestInvoiceNow({ ...bound, request_id: key })).toMatchObject({ code, error: expect.any(String) }); }
    // Contract 1.2.0: 50 buyer-correction requests per customer in any 12 months. Before it,
    // AskOne's enum refused the code and the dialog said the service was unavailable.
    vi.spyOn(service, "requestBuyerCorrection").mockRejectedValueOnce(new InvoiceConflict("correction_limit"));
    expect(await askForInvoiceCorrection({ ...bound, documentId: issued.id, request_id: key })).toMatchObject({ code: "correction_limit", error: "This organization has reached the yearly limit for invoice corrections. Contact Support." });
    vi.spyOn(service, "saveBillingDetails").mockRejectedValueOnce(new InvoiceValidation("invalid_fields", { city: "future_code", name: "required", country: "invalid_country" }));
    expect(await saveInvoiceBillingDetails({ ...bound, details: seed.billing.details, version: "v1" })).toMatchObject({ code: "invalid_fields", fields: { city: "Check this field's format and length.", name: "Enter this field.", country: "Choose a valid country." } });
  });
});
describe("writes are bound to the organization the page was loaded for", () => {
  // 2026-11-17: an admin of two organizations switched in another tab before a
  // queued Save dispatched, and the session's new organization received the
  // first one's draft. The page's organization now travels with every write.
  it("returns the loaded organization and refuses a write for any other, or none, before the service", async () => {
    expect(await loadOrganizationInvoicePage()).toMatchObject({ organization: "org_a" });
    const write = vi.spyOn(service, "saveBillingDetails"), ask = vi.spyOn(service, "requestBuyerCorrection"), expedite = vi.spyOn(service, "requestInvoiceNow");
    for (const organization of [{ organization: "org_b" }, {}, { organization: null }]) {
      expect(await saveInvoiceBillingDetails({ ...organization, details: seed.billing.details, version: null })).toMatchObject({ code: "organization_changed" });
      expect(await askForInvoiceCorrection({ ...organization, documentId: issued.id, request_id: key })).toMatchObject({ code: "organization_changed" });
      expect(await requestInvoiceNow({ ...organization, request_id: key })).toMatchObject({ code: "organization_changed" });
    }
    expect(write).not.toHaveBeenCalled(); expect(ask).not.toHaveBeenCalled(); expect(expedite).not.toHaveBeenCalled();
  });
  it("checks permission before the binding, so a moderator still reads a permission refusal", async () => {
    mock.current.mockResolvedValue({ workspace, caller: { ...caller, orgRole: "org:moderator" } });
    expect(await saveInvoiceBillingDetails({ organization: "org_b", details: seed.billing.details, version: null })).toMatchObject({ code: "permission" });
  });
});
describe("Issue now sends back what the list showed", () => {
  it("passes a 128-character payment reference that ends in an emoji to the service", async () => {
    const expedite = vi.spyOn(service, "requestInvoiceNow"), ref = `${"x".repeat(127)}\u{1F4C4}`;
    await requestInvoiceNow({ ...bound, request_id: key, payment_ref: ref });
    expect(expedite).toHaveBeenCalledWith("org_a", key, ref);
  });
});
describe("direct PDF operation", () => {
  it("serves a document whose id is longer than 128 characters, as v1 allows", async () => {
    const long = { ...issued, id: `doc_${"x".repeat(200)}` };
    service = createMockInvoiceService({ customers: { org_a: { ...seed, documents: [long] } }, now: () => new Date(MOCK_REFERENCE_TIME) }); mock.service = service;
    expect((await loadOrganizationInvoicePage()).items!.map(i => i.id)).toEqual([long.id]);
    expect((await pdf(long.id)).status).toBe(200);
  });
  it("makes exactly one service call, without listing, and sanitizes the supplied filename", async () => {
    const list = vi.spyOn(service, "listDocuments"), read = vi.spyOn(service, "getDocumentPdf");
    const original = await service.getDocumentPdf("org_a", issued.id); read.mockClear(); read.mockResolvedValue({ ...original, filename: 'a/../bad"name.pdf' });
    const response = await pdf(issued.id); expect(response.status).toBe(200); expect(read).toHaveBeenCalledExactlyOnceWith("org_a", issued.id); expect(list).not.toHaveBeenCalled();
    expect(response.headers.get("Content-Disposition")).toBe('attachment; filename="a_.._bad_name.pdf"');
    expect(response.headers.get("Cache-Control")).toBe("no-store"); expect(response.headers.get("X-Content-Type-Options")).toBe("nosniff"); expect(new TextDecoder().decode(await response.arrayBuffer())).toMatch(/^%PDF-/);
  });
  it("returns identical 404s for foreign, unknown and pending, and 503 for unavailable", async () => {
    for (const id of ["doc_foreign", "doc_unknown", seed.documents[0].id]) { const result = await pdf(id); expect(result.status).toBe(404); expect(await result.text()).toBe("Document not found."); expect(result.headers.get("Cache-Control")).toBe("no-store"); }
    vi.spyOn(service, "getDocumentPdf").mockRejectedValue(new InvoiceUnavailable()); const down = await pdf(issued.id); expect(down.status).toBe(503); expect(down.headers.get("Cache-Control")).toBe("no-store");
  });
});
