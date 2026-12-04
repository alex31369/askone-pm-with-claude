import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
vi.mock("@/lib/env", () => ({ env: () => ({ APP_URL: process.env.APP_URL,
  NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY: process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY }) }));
import { GET as root, OPTIONS } from "@/app/.well-known/oauth-protected-resource/route";
import { GET as specific } from "@/app/.well-known/oauth-protected-resource/api/mcp/route";
import { GET as authorization } from "@/app/.well-known/oauth-authorization-server/route";
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe("public MCP OAuth metadata", () => {
  it.each(["test", "live"])("selects the configured %s issuer and canonical resource on both aliases", async mode => {
    const host = mode === "test" ? "development.clerk.accounts.dev" : "clerk.askone.example";
    const origin = mode === "test" ? "https://development-tunnel.example" : "https://askone.example";
    vi.stubEnv("APP_URL", origin); vi.stubEnv("NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY", `pk_${mode}_${Buffer.from(`${host}$`).toString("base64")}`);
    for (const handler of [root, specific]) {
      const response = handler(new Request("https://attacker.example/.well-known/oauth-protected-resource", {
        headers: { Origin: "https://client.example", "X-Forwarded-Host": "attacker.example" },
      }));
      expect(response.status).toBe(200);
      expect(response.headers.get("Cache-Control")).toBe("max-age=3600");
      expect(response.headers.get("Access-Control-Allow-Origin")).toBe("*");
      expect(await response.json()).toMatchObject({ resource: `${origin}/api/mcp`, authorization_servers: [`https://${host}`],
        scopes_supported: ["openid", "profile", "email", "user:org:read"], bearer_methods_supported: ["header"],
        token_introspection_endpoint: `https://${host}/oauth/token_info` });
    }
    const metadata = { issuer: `https://${host}`, authorization_endpoint: `https://${host}/oauth/authorize`,
      token_endpoint: `https://${host}/oauth/token`, registration_endpoint: `https://${host}/oauth/register`,
      code_challenge_methods_supported: ["S256"], client_id_metadata_document_supported: true };
    const fetch = vi.fn().mockResolvedValue(Response.json(metadata)); vi.stubGlobal("fetch", fetch);
    const response = await authorization();
    expect(fetch).toHaveBeenCalledExactlyOnceWith(`https://${host}/.well-known/oauth-authorization-server`);
    expect(await response.json()).toEqual(metadata);
    expect(response.headers.get("Access-Control-Allow-Origin")).toBe("*");
    expect(response.headers.get("Cache-Control")).toBe("max-age=3600");
  });
  it("allows metadata CORS preflight and excludes discovery from Clerk proxy", () => {
    const response = OPTIONS();
    expect(response.status).toBe(200); expect(response.headers.get("Access-Control-Allow-Methods")).toBe("GET, OPTIONS");
    const source = readFileSync("src/proxy.ts", "utf8");
    expect(source).toContain('\\\\.well-known(?:/|$)');
  });
  it("does not cache or publish bad upstream discovery", async () => {
    vi.stubEnv("APP_URL", "https://askone.example");
    vi.stubEnv("NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY", `pk_test_${Buffer.from("clerk.example$").toString("base64")}`);
    for (const response of [Response.json({ issuer: "https://wrong.example" }), Response.json({ error: "unavailable" }, { status: 503 })]) {
      vi.stubGlobal("fetch", vi.fn().mockResolvedValue(response));
      const result = await authorization();
      expect(result.status).toBe(502); expect(result.headers.get("Cache-Control")).toBe("no-store");
      expect(result.headers.get("Access-Control-Allow-Origin")).toBe("*");
    }
  });
});
