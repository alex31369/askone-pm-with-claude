import { describe, expect, it, vi } from "vitest";
import { createPublicKeyPreflight } from "../integration/support/public-key-preflight";

// Only read-only response classification and promise caching are real here.
// Provider responses and key presence are fake; no client, credential or
// development database is loaded by this unit suite.
describe("public-key integration preflight", () => {
  it("skips a missing key loudly once without making a request", async () => {
    const probe = vi.fn(), warn = vi.fn();
    const preflight = createPublicKeyPreflight({ configured: false, probe, warn });
    const first = preflight();
    expect(preflight()).toBe(first);
    expect(await first).toBe(false);
    expect(await preflight()).toBe(false);
    expect(probe).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledOnce();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("SUPABASE_PUBLISHABLE_KEY is not set"));
  });

  it.each([
    ["permission denial", { status: 403, error: { code: "42501" } }],
    ["anonymous SQL permission denial at HTTP 401", { status: 401, error: { code: "42501" } }],
    ["successful read under older grants", { status: 200, error: null }],
  ])("accepts %s and caches concurrent probes", async (_, response) => {
    const probe = vi.fn().mockResolvedValue(response), warn = vi.fn();
    const preflight = createPublicKeyPreflight({ configured: true, probe, warn });
    const first = preflight(), concurrent = preflight();
    expect(concurrent).toBe(first);
    expect(await Promise.all([first, concurrent, preflight()])).toEqual([true, true, true]);
    expect(probe).toHaveBeenCalledOnce();
    expect(warn).not.toHaveBeenCalled();
  });

  it("fails a configured gateway-rejected HTTP 401 without logging its key or error body", async () => {
    const credentialCanary = "fake-credential-that-must-not-be-reported";
    const bodyCanary = "gateway-body-that-must-not-be-reported";
    const probe = vi.fn().mockResolvedValue({ status: 401, error: { message: credentialCanary, details: bodyCanary } });
    const warn = vi.fn(), preflight = createPublicKeyPreflight({ configured: true, probe, warn });
    const first = preflight();
    expect(preflight()).toBe(first);
    const failure = await first.catch(error => error as Error);
    expect(failure).toBeInstanceOf(Error);
    expect((failure as Error).message).toContain("SUPABASE_PUBLISHABLE_KEY was rejected");
    expect((failure as Error).message).toContain("HTTP 401");
    expect(String(failure)).not.toContain(credentialCanary);
    expect(String(failure)).not.toContain(bodyCanary);
    expect((failure as Error).cause).toBeUndefined();
    await expect(preflight()).rejects.toThrow("HTTP 401");
    expect(probe).toHaveBeenCalledOnce();
    expect(warn).not.toHaveBeenCalled();
  });

  it.each([403, 404, 500, 0])("does not treat an unrelated HTTP %s error as a valid denial", async status => {
    const errorCanary = "provider-error-body-is-private";
    const probe = vi.fn().mockResolvedValue({ status, error: { code: "PGRST202", message: errorCanary } });
    const warn = vi.fn(), preflight = createPublicKeyPreflight({ configured: true, probe, warn });
    const failure = await preflight().catch(error => error as Error);
    expect(failure).toBeInstanceOf(Error);
    expect((failure as Error).message).toContain("could not establish an accepted development credential");
    expect(String(failure)).not.toContain(errorCanary);
    expect(warn).not.toHaveBeenCalled();
  });

  it("redacts transport failures instead of attaching an error containing request credentials", async () => {
    const credentialCanary = "fake-credential-in-transport-error";
    const warn = vi.fn();
    const preflight = createPublicKeyPreflight({
      configured: true, probe: vi.fn().mockRejectedValue(new Error(credentialCanary)), warn,
    });
    const failure = await preflight().catch(error => error as Error);
    expect(failure).toBeInstanceOf(Error);
    expect((failure as Error).message).toContain("failed before a PostgREST response");
    expect(String(failure)).not.toContain(credentialCanary);
    expect((failure as Error).cause).toBeUndefined();
    expect(warn).not.toHaveBeenCalled();
  });
});
