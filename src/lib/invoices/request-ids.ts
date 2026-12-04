import type { CorrectionState } from "@/app/invoice-page-actions";
import { attempt } from "@/lib/action-call";

type RequestTarget = readonly ["correction", documentId: string] | readonly ["invoice", paymentRef?: string];
const pendingIds = new Map<string, string>();

// 2026-11-20: a lost reply could mint another UUID when the control reopened.
export async function attemptInvoiceRequest(organization: string | undefined, target: RequestTarget, send: (id: string) => Promise<CorrectionState>): Promise<CorrectionState> {
  // The omitted payment reference has its own key even if a real reference is "missing".
  const [kind, reference] = target;
  const key = JSON.stringify([organization, kind, reference]);
  const id = pendingIds.get(key) ?? crypto.randomUUID();
  pendingIds.set(key, id);
  const result: CorrectionState = await attempt(() => send(id));
  const final = !!result.document || (result.code !== undefined && result.code !== "unavailable");
  if (final && pendingIds.get(key) === id) pendingIds.delete(key);
  return result;
}
