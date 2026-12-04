export function invoiceContractTarget(source: Record<string, string | undefined>) {
  const baseUrl = source.INVOICE_SERVICE_URL, key = source.INVOICE_SERVICE_KEY;
  if (!baseUrl || baseUrl === "mock" || !key?.trim()) throw new Error("Live invoice contract tests require an HTTPS INVOICE_SERVICE_URL and INVOICE_SERVICE_KEY from the process environment; mock is refused.");
  let url: URL; try { url = new URL(baseUrl); } catch { throw new Error("INVOICE_SERVICE_URL must be an HTTPS base URL."); }
  if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash) throw new Error("INVOICE_SERVICE_URL must be an HTTPS base URL without credentials, query or fragment.");
  return { baseUrl, key };
}
