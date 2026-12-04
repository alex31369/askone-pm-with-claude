import { describe, expect, it } from "vitest";
import type { CorrectionState } from "@/app/invoice-page-actions";
import { attemptInvoiceRequest } from "@/lib/invoices/request-ids";
import { sampleCustomer } from "@/lib/invoices/sample";

const document = sampleCustomer().documents[0];

async function send(organization: string, target: Parameters<typeof attemptInvoiceRequest>[1], result: CorrectionState | Error) {
  let id: string | undefined;
  const answer = await attemptInvoiceRequest(organization, target, async requestId => {
    id = requestId;
    if (result instanceof Error) throw result;
    return result;
  });
  return { id, answer };
}

describe("invoice request IDs", () => {
  it("keeps the UUID after a lost reply or unavailable response", async () => {
    const target = ["correction", "doc_1"] as const;
    const lost = await send("org_unknown", target, new Error("Reply lost"));
    expect(lost.answer).toEqual({ error: expect.any(String) });
    expect(lost.id).toMatch(/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i);
    const unavailable = await send("org_unknown", target, { code: "unavailable", error: "Try again" });
    expect(unavailable.id).toBe(lost.id);
    expect((await send("org_unknown", target, { document })).id).toBe(lost.id);
  });

  it.each([
    { document },
    ...["permission", "origin", "organization_changed", "not_found", "not_correctable", "correction_pending", "nothing_to_correct", "correction_limit", "already_invoiced", "request_open", "validation", "invalid_request", "future_refusal"].map(code => ({ code, error: "Refused" })),
  ])("retires the UUID on a final answer: $code", async result => {
    const first = await send("org_final", ["invoice", "pay_1"], result);
    expect(first.answer).toEqual(result);
    expect((await send("org_final", ["invoice", "pay_1"], { document })).id).not.toBe(first.id);
  });

  it("keeps organizations, operation kinds and targets independent", async () => {
    const unavailable = { code: "unavailable" };
    const first = await send("org_a", ["invoice", "pay_1"], unavailable);
    const others = await Promise.all([
      send("org_b", ["invoice", "pay_1"], unavailable),
      send("org_a", ["invoice", "pay_2"], unavailable),
      send("org_a", ["correction", "pay_1"], unavailable),
      send("org_a", ["invoice", undefined], unavailable),
      send("org_a", ["invoice", "missing"], unavailable),
      send("org_a", ["invoice", ""], unavailable),
    ]);
    expect(new Set([first.id, ...others.map(other => other.id)]).size).toBe(7);
    expect((await send("org_a", ["invoice", "pay_1"], { document })).id).toBe(first.id);
    expect((await send("org_a", ["invoice"], { document })).id).toBe(others[3].id);
  });

  it("does not let a late final answer retire a newer UUID for the same target", async () => {
    const org = "org_concurrent", payment = "pay_1";
    let finish!: (result: CorrectionState) => void, heldId: string | undefined;
    const held = attemptInvoiceRequest(org, ["invoice", payment], id => {
      heldId = id;
      return new Promise(resolve => { finish = resolve; });
    });
    expect((await send(org, ["invoice", payment], { document })).id).toBe(heldId);
    const next = await send(org, ["invoice", payment], { code: "unavailable" });
    expect(next.id).not.toBe(heldId);
    finish({ document });
    await held;
    expect((await send(org, ["invoice", payment], { document })).id).toBe(next.id);
  });
});
