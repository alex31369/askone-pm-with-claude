import type { Page } from "@playwright/test";

/** Clerk's native profile may prefetch its own Billing tab even while Invoices
 * is open. Answer those requests locally: no Clerk Billing request may leave
 * this bounded run. Empty collections keep the native shell usable on resize. */
export async function offlineClerkBilling(page: Page) {
  await page.route(/\/(commerce|billing)(\/|\?)/, route => {
    const path = new URL(route.request().url()).pathname;
    const response = path.endsWith("/subscription") ? {
      object: "commerce_subscription", id: "csub_invoice_capture", status: "active", payer_id: "cpayer_invoice_capture",
      created_at: 0, updated_at: 0, active_at: 0, past_due_at: null, subscription_items: [], items: [], next_payment: null,
    } : { object: "collection", data: [], total_count: 0 };
    return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ response }) });
  });
}
