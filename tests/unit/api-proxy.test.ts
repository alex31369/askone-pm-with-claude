import { describe, expect, it, vi } from "vitest";
import { unstable_doesMiddlewareMatch } from "next/experimental/testing/server";
vi.mock("server-only", () => ({})); // Proxy now imports the server-only Zoom cookie bootstrap.
vi.mock("@clerk/nextjs/server", () => ({ clerkMiddleware: vi.fn() }));
import { config } from "@/proxy";

describe("Clerk transport isolation", () => {
  it.each(["/api/v1/rooms", "/api/v1/rooms/ABC123", "/api/v1/rooms/ABC123/surveys", "/api/mcp"])("excludes %s from Clerk without granting data access", url => {
    expect(unstable_doesMiddlewareMatch({ config, nextConfig: {}, url })).toBe(false);
  });
  it.each(["/rooms", "/rooms/settings", "/rooms/ABC123", "/r/ABC123"])("keeps existing session/CSP middleware on %s", url => {
    expect(unstable_doesMiddlewareMatch({ config, nextConfig: {}, url })).toBe(true);
  });
  // 2026-11-17: a document id holding a static-file extension (`.csv`, `.doc`,
  // `.png` ...) took its PDF route out of the matcher, so Clerk never ran and
  // the download answered that invoices were unavailable.
  it.each(["/invoices/doc_01/pdf", "/invoices/invoice.csv/pdf", "/invoices/inv.2026.docs/pdf", "/invoices/scan.png/pdf"])("runs session middleware on the invoice PDF route %s", url => {
    expect(unstable_doesMiddlewareMatch({ config, nextConfig: {}, url })).toBe(true);
  });
});
