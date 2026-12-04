import "server-only";
import { authServerMetadataHandlerClerk, metadataCorsOptionsRequestHandler, protectedResourceHandlerClerk } from "@clerk/mcp-tools/next";
import { generateClerkProtectedResourceMetadata } from "@clerk/mcp-tools/server";
import { env } from "./env";

export const MCP_OAUTH_SCOPES = ["openid", "profile", "email", "user:org:read"] as const;
export const MCP_RESOURCE_METADATA_PATH = "/.well-known/oauth-protected-resource/api/mcp";

/** Both aliases identify one endpoint. Authority comes from configuration,
 * never Host/forwarded headers. The publishable key encodes Clerk's issuer. */
export function mcpOAuthConfig() {
  const config = env();
  const resource = new URL("/api/mcp", config.APP_URL).href;
  const metadata = generateClerkProtectedResourceMetadata({
    publishableKey: config.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY, resourceUrl: resource,
  });
  return { resource, issuer: metadata.authorization_servers[0],
    resourceMetadata: new URL(MCP_RESOURCE_METADATA_PATH, config.APP_URL).href };
}

export function mcpResourceMetadata(request: Request) {
  const { resource, issuer } = mcpOAuthConfig();
  return protectedResourceHandlerClerk({ resource, scopes_supported: [...MCP_OAUTH_SCOPES],
    bearer_methods_supported: ["header"], resource_name: "AskOne host MCP",
    token_introspection_endpoint: `${issuer}/oauth/token_info`,
    authorization_data_locations_supported: ["header"],
    service_documentation: new URL("/support", env().APP_URL).href,
  })(request);
}

/** Preserve Clerk's real endpoints/capabilities rather than inventing them. */
export async function mcpAuthorizationMetadata() {
  try {
    const response = await authServerMetadataHandlerClerk()();
    const metadata: unknown = await response.clone().json();
    if (!metadata || typeof metadata !== "object" || !("issuer" in metadata) || metadata.issuer !== mcpOAuthConfig().issuer) {
      throw new Error("Unexpected authorization server metadata");
    }
    return response;
  } catch {
    return Response.json({ error: "OAuth discovery is temporarily unavailable." }, { status: 502, headers: {
      "Cache-Control": "no-store", "Access-Control-Allow-Origin": "*",
    } });
  }
}

export const mcpMetadataOptions = metadataCorsOptionsRequestHandler();

export function mcpBearerChallenge(request: Request) {
  return `Bearer resource_metadata="${mcpOAuthConfig().resourceMetadata}"${request.headers.has("authorization") ? ', error="invalid_token"' : ""}`;
}
