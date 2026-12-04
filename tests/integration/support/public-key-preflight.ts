type ProbeResponse = { status: number; error: { code?: string } | null };

/** A cached, read-only credential check, independent of the service client.
 * A missing key skips loudly. A configured key must reach PostgREST before a
 * permission denial can count as evidence; gateway rejection is a failure.
 * Never include the key, provider error body or transport error in diagnostics.
 */
export function createPublicKeyPreflight(options: {
  configured: boolean;
  probe: () => PromiseLike<ProbeResponse>;
  warn: (message: string) => void;
}): () => Promise<boolean> {
  let pending: Promise<boolean> | undefined;
  return () => pending ??= (async () => {
    if (!options.configured) {
      options.warn("[integration] public-key permission checks skipped: SUPABASE_PUBLISHABLE_KEY is not set — see .env.example");
      return false;
    }
    let result: ProbeResponse;
    try {
      result = await options.probe();
    } catch {
      throw new Error("Public-key preflight failed before a PostgREST response; public-key permission checks did not run.");
    }
    // PostgREST may use HTTP 401 for an anon role's SQL permission denial.
    // Its 42501 proves the key reached SQL, so that case is not a gateway key
    // rejection. A 200 read supports legacy grants plus deny-all RLS; the actual
    // permission tests separately pin successful empty legacy reads and revoked
    // 011 grants.
    if (result.error?.code === "42501" || (result.status === 200 && result.error === null)) return true;
    if (result.status === 401) {
      throw new Error("SUPABASE_PUBLISHABLE_KEY was rejected by the configured development project (HTTP 401). Set that project's publishable key before running public-key permission checks.");
    }
    throw new Error("Public-key preflight could not establish an accepted development credential; public-key permission checks did not run.");
  })();
}
