import { Children, createElement, isValidElement, useState, useTransition, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { askForInvoiceCorrection, requestInvoiceNow, type CorrectionState } from "@/app/invoice-page-actions";
import { Btn } from "@/components/kit";
import { InvoiceCorrectionDialog } from "@/components/screens/InvoiceCorrectionDialog";
import { InvoiceOrganization } from "@/components/screens/InvoiceOrganization";
import { InvoiceRequest } from "@/components/screens/InvoiceRequest";
import { invoiceListItems } from "@/lib/invoices/page-model";
import { MOCK_REFERENCE_TIME, sampleCustomer } from "@/lib/invoices/sample";

vi.mock("@/app/invoice-page-actions", () => ({ askForInvoiceCorrection: vi.fn(), requestInvoiceNow: vi.fn() }));
vi.mock("react", async importOriginal => {
  const react = await importOriginal<typeof import("react")>();
  return { ...react, useState: vi.fn(react.useState), useTransition: vi.fn(react.useTransition) };
});

const seed = sampleCustomer();
const item = invoiceListItems(seed.documents, true, new Date(MOCK_REFERENCE_TIME)).find(row => row.canCorrect)!;
const document = seed.documents[0];
const ask = vi.mocked(askForInvoiceCorrection), request = vi.mocked(requestInvoiceNow);
beforeEach(() => { ask.mockReset(); request.mockReset(); });

function buttonAction(children: ReactNode, label: string): (() => void) | undefined {
  for (const node of Children.toArray(children)) {
    if (!isValidElement<{ children?: ReactNode; onClick?: () => void }>(node)) continue;
    if (node.type === Btn && node.props.children === label) return node.props.onClick;
    const action = buttonAction(node.props.children, label);
    if (action) return action;
  }
}

// Render the shipped controls and invoke their handlers in Node. Each control
// owns a state slot and a transition promise for observing what a click does.
function control(render: () => ReactElement, organization: string) {
  let state: CorrectionState = {}, tree: ReactElement, transition: Promise<unknown> | undefined;
  function Control() {
    vi.mocked(useState<CorrectionState>).mockImplementationOnce(() => [state, next => {
      state = (typeof next === "function" ? next(state) : next) ?? {};
    }]);
    vi.mocked(useTransition).mockImplementationOnce(() => [false, work => { transition = Promise.resolve(work()); }]);
    tree = render();
    return tree;
  }
  const markup = () => renderToStaticMarkup(createElement(InvoiceOrganization.Provider, { value: organization }, createElement(Control)));
  return { markup, async click(label: string) {
    markup();
    const action = buttonAction(tree, label);
    if (!action) throw new Error(`No button named ${label}`);
    transition = undefined;
    action();
    await transition;
  } };
}

describe("invoice request controls", () => {
  it("replays a lost correction reply after closing and reopening, then retires the accepted id", async () => {
    const onClose = vi.fn(), onRequested = vi.fn();
    const open = () => control(() => InvoiceCorrectionDialog({ item, billing: seed.billing, onClose, onRequested }), "org_correction");
    ask.mockRejectedValueOnce(new Error("Reply lost")).mockResolvedValue({ document });
    const first = open();
    await first.click("Ask for correction");
    expect(first.markup()).toContain("Retry correction");
    await first.click("Cancel");
    expect(onClose).toHaveBeenCalledOnce();
    const reopened = open();
    await reopened.click("Ask for correction");
    expect(ask).toHaveBeenCalledTimes(2);
    expect(ask.mock.calls[1]).toEqual(ask.mock.calls[0]);
    expect(ask.mock.calls[0][0]).toMatchObject({ organization: "org_correction", documentId: item.id, request_id: expect.any(String) });
    expect(onRequested).toHaveBeenCalledOnce();
    expect(reopened.markup()).toContain("listed as pending and gets its number and PDF once issued.");
    expect(reopened.markup()).toContain("Refresh invoices to check its progress.");
    expect(reopened.markup()).not.toContain("appears in the list once");
    await reopened.click("Done");
    await open().click("Ask for correction");
    expect(ask.mock.calls[2]).not.toEqual(ask.mock.calls[0]);
  });

  it.each([undefined, "payment-1"])("replays an unavailable invoice request after reopening, then retires a refusal for %s", async paymentRef => {
    const onReload = vi.fn();
    const open = () => control(() => InvoiceRequest({ paymentRef, onReload }), "org_invoice");
    const trigger = paymentRef === undefined ? "Missing an invoice?" : "Issue now";
    request.mockResolvedValueOnce({ code: "unavailable", error: "Unavailable" }).mockResolvedValueOnce({ code: "request_open", error: "Already open" }).mockResolvedValue({ document });
    const first = open();
    await first.click(trigger);
    expect(first.markup()).toContain("Retry request");
    const reopened = open();
    await reopened.click(trigger);
    expect(request).toHaveBeenCalledTimes(2);
    expect(request.mock.calls[1]).toEqual(request.mock.calls[0]);
    expect(request.mock.calls[0][0]).toEqual({ organization: "org_invoice", request_id: expect.any(String), ...(paymentRef === undefined ? {} : { payment_ref: paymentRef }) });
    const another = open();
    await another.click(trigger);
    expect(request.mock.calls[2]).not.toEqual(request.mock.calls[0]);
    expect(onReload).toHaveBeenCalledOnce();
    expect(another.markup()).toContain("Request sent. The invoice is listed as pending and gets its number and PDF once issued.");
    expect(another.markup()).not.toContain("appears here once");
  });

  it("clears the open-request refusal on Reload, including when the control stays mounted", async () => {
    request.mockResolvedValueOnce({ code: "request_open", error: "An invoice request is already open. Reload the list." });
    const onReload = vi.fn(), missing = control(() => InvoiceRequest({ onReload }), "org_reload");
    await missing.click("Missing an invoice?");
    expect(missing.markup()).toContain("An invoice request is already open.");
    await missing.click("Reload");
    expect(onReload).toHaveBeenCalledOnce();
    expect(missing.markup()).not.toContain("An invoice request is already open.");
    expect(missing.markup()).toContain(">Missing an invoice?</button>");
  });
});
