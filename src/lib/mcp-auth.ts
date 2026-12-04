import "server-only";
import { clerkClient, verifyToken } from "@clerk/nextjs/server";
import { TokenVerificationErrorReason } from "@clerk/backend/errors";
import { z } from "zod";
import { ApiError, API_TOKEN_SCOPES } from "./api-contract";
import { requireApiToken, type ApiPrincipal } from "./api-tokens";
import { hasPermission, type WorkspaceRef } from "./authz";
import { db } from "./db";
import { env } from "./env";
import type { SeenCaller } from "./mcp-call-log";
import { mcpOAuthConfig } from "./mcp-oauth-metadata";
import { rateLimit } from "./rate-limit";

const oauthClaims = z.object({
  sub: z.string().startsWith("user_"), client_id: z.string().min(1).max(2048),
  iss: z.url(), exp: z.number().int(), aud: z.union([z.string(), z.array(z.string())]),
  scope: z.string().optional(), scp: z.array(z.string()).optional(),
  org_id: z.string().startsWith("org_").optional(),
});
export type McpOAuthIdentity = { userId: string; clientId: string; orgId: string | null; scopes: string[] };
export type McpOAuthVerifier = { verify(token: string): Promise<McpOAuthIdentity | null> };

const invalidTokenReasons = new Set<string>([
  TokenVerificationErrorReason.TokenExpired, TokenVerificationErrorReason.TokenInvalid,
  TokenVerificationErrorReason.TokenInvalidAlgorithm, TokenVerificationErrorReason.TokenInvalidAuthorizedParties,
  TokenVerificationErrorReason.TokenInvalidSignature, TokenVerificationErrorReason.TokenNotActiveYet,
  TokenVerificationErrorReason.TokenIatInTheFuture, TokenVerificationErrorReason.TokenVerificationFailed,
  // An unknown kid after a successful JWKS lookup is an invalid credential.
  TokenVerificationErrorReason.JWKKidMismatch,
]);
function authorizationUnavailable() {
  return new ApiError(503, "authorization_unavailable", "OAuth authorization could not be checked. Try again later.");
}

/** Clerk's verifier fetches JWKS from the Backend API, with our secret key,
 * whenever a token names a `kid` its cache lacks. Without a gate, a stranger
 * sending JWT-shaped strings with random kids makes every unauthenticated
 * request a Backend API call (with retries) against the quota the whole app
 * shares, and `/api/*` has no edge budget. Before verifyToken, a kid this
 * instance has not seen in Clerk's key list refreshes that list at most once a
 * minute (a failed refresh too) and is otherwise refused as invalid. The kid is
 * read from the unverified header only to choose whether to look; it confers
 * nothing. */
export const SIGNING_KEY_REFRESH_MS = 60_000;

function headerKid(token: string): string | null {
  const segments = token.split(".");
  if (segments.length !== 3) return null;
  try {
    const header: unknown = JSON.parse(Buffer.from(segments[0], "base64url").toString("utf8"));
    if (!header || typeof header !== "object" || !("kid" in header)) return null;
    return typeof header.kid === "string" && header.kid.length > 0 && header.kid.length <= 256 ? header.kid : null;
  } catch {
    return null;
  }
}

async function loadSigningKeyIds(): Promise<string[]> {
  const { keys } = await (await clerkClient()).jwks.getJwks();
  return (keys ?? []).map(key => key.kid).filter(kid => typeof kid === "string");
}

/** Installed OAuth auth objects and verifyClerkToken omit org_id. Use Clerk's
 * JWT verifier to retain it, accepting only RFC 9068 access-token headers.
 * Claims are read only AFTER signature/time/audience verification. */
export function createClerkMcpOAuthVerifier(loadKeyIds = loadSigningKeyIds, now = Date.now): McpOAuthVerifier {
  let known: { ids: Set<string>; at: number } | null = null;
  let failedAt: number | null = null;
  let loading: Promise<Set<string>> | null = null;
  async function knownKid(kid: string): Promise<boolean> {
    if (known?.ids.has(kid)) return true;
    const last = Math.max(known?.at ?? -Infinity, failedAt ?? -Infinity);
    if (now() - last < SIGNING_KEY_REFRESH_MS) {
      if (failedAt !== null && failedAt === last) throw authorizationUnavailable();
      return false;
    }
    loading ??= loadKeyIds().then(ids => {
      known = { ids: new Set(ids), at: now() };
      failedAt = null;
      return known.ids;
    }, error => {
      failedAt = now();
      throw error;
    }).finally(() => { loading = null; });
    try {
      return (await loading).has(kid);
    } catch {
      throw authorizationUnavailable();
    }
  }
  return { async verify(token) {
    const kid = headerKid(token);
    if (!kid || !(await knownKid(kid))) return null;
    const { issuer, resource } = mcpOAuthConfig();
    let payload: unknown;
    try {
      payload = await verifyToken(token, {
        secretKey: env().CLERK_SECRET_KEY, audience: resource,
        headerType: ["at+jwt", "application/at+jwt"], clockSkewInMs: 5000,
      });
    } catch (error) {
      if (error && typeof error === "object" && "reason" in error && invalidTokenReasons.has(String(error.reason))) return null;
      // JWKS transport/configuration failures are retryable infrastructure
      // errors. A new login cannot repair them; never challenge with 401.
      throw authorizationUnavailable();
    }
    const parsed = oauthClaims.safeParse(payload);
    if (!parsed.success) return null;
    const claims = parsed.data;
    // Real development DCR + PKCE grant (2026-10-06, oauth:acceptance) emits
    // aud=resource, client_id and scope although discovery omits the latter
    // two from claims_supported. The resource audience binds it to AskOne;
    // retain the explicit check because Clerk skips absent aud. Do not decode
    // unverified claims or assume the discovery list is the emitted shape.
    if (claims.iss !== issuer || ![claims.aud].flat().includes(resource) || claims.exp <= Math.floor(Date.now() / 1000)) return null;
    return { userId: claims.sub, clientId: claims.client_id, orgId: claims.org_id ?? null,
      scopes: claims.scp ?? claims.scope?.split(/\s+/).filter(Boolean) ?? [] };
  } };
}

export const clerkMcpOAuthVerifier = createClerkMcpOAuthVerifier();

type McpAuthDependencies = {
  verifier: McpOAuthVerifier;
  membershipRole(orgId: string, userId: string): Promise<string | null>;
  workspace(orgId: string): Promise<WorkspaceRef | null>;
  limit: typeof rateLimit;
};
const dependencies: McpAuthDependencies = {
  verifier: clerkMcpOAuthVerifier,
  async membershipRole(orgId, userId) {
    try {
      const client = await clerkClient();
      // No membership cache: a completed demotion/removal affects the next request.
      const result = await client.organizations.getOrganizationMembershipList({
        organizationId: orgId, userId: [userId], limit: 1,
      });
      const membership = result.data.find(row => row.organization.id === orgId && row.publicUserData?.userId === userId);
      return membership?.role ?? null;
    } catch (error) {
      if (error && typeof error === "object" && "status" in error && error.status === 404) return null;
      throw new ApiError(503, "authorization_unavailable", "Organization access could not be checked. Try again later.");
    }
  },
  async workspace(orgId) {
    const { data, error } = await db().from("workspaces").select("id,kind,clerk_org_id")
      .eq("kind", "organization").eq("clerk_org_id", orgId).maybeSingle();
    if (error) throw error;
    return data;
  },
  limit: rateLimit,
};

/** Same principal as API tokens. tokenId is an actor key here, not a token DB
 * row. rateLimit persists only its hash; refreshed tokens share the pair's bucket.
 * Admission is keyed on the user alone: registration is open (DCR/CIMD), so a
 * client_id costs nothing to mint and must not multiply the Clerk-lookup bound. */
export async function requireMcpPrincipal(request: Request, adapters = dependencies, seen?: SeenCaller): Promise<ApiPrincipal> {
  const authorization = request.headers.get("authorization");
  // Existing product prefix is ask_, not Clerk's unrelated ak_ API keys.
  // Malformed ask_ credentials retain the existing API-token refusal path.
  if (/^Bearer\s+ask_/i.test(authorization ?? "")) return requireApiToken(request, seen);
  const bearer = /^Bearer ([^\s]+)$/i.exec(authorization ?? "");
  const identity = bearer ? await adapters.verifier.verify(bearer[1]) : null;
  if (!identity) throw new ApiError(401, "invalid_token", "Sign in with AskOne or supply a valid organization API token.");
  // Verified claims only, reported before any refusal below can happen.
  const verified = { auth: "oauth", userId: identity.userId, clientId: identity.clientId, orgId: identity.orgId } as const;
  seen?.({ ...verified, workspaceId: null });
  if (!identity.orgId) throw new ApiError(403, "organization_required", "Select an organization when connecting AskOne. This OAuth token has no organization.");
  if (!identity.scopes.includes("user:org:read")) throw new ApiError(403, "insufficient_scope", "Reconnect AskOne with the user:org:read scope to select an organization.");
  const workspace = await adapters.workspace(identity.orgId);
  if (!workspace || workspace.kind !== "organization" || workspace.clerk_org_id !== identity.orgId) {
    throw new ApiError(403, "organization_not_found", "Organization not found in AskOne. Open your organization's dashboard in AskOne before connecting.");
  }
  seen?.({ ...verified, workspaceId: workspace.id });
  const actor = JSON.stringify(["oauth", identity.clientId, identity.userId]);
  // A signed organization claim locates the counter, not data authority. Bound
  // live Clerk lookups for refused members too, before asking for membership,
  // per user across every client they register.
  const admissionLimit = await adapters.limit(workspace.id, JSON.stringify(["oauth-admission", identity.userId]), "mcp-oauth-admission", 60);
  if (admissionLimit) throw new ApiError(429, "rate_limited", "Too many requests. Try again later.", admissionLimit.retryAfter);
  const role = await adapters.membershipRole(identity.orgId, identity.userId);
  const caller = { userId: identity.userId, orgId: identity.orgId, orgRole: role };
  if (!hasPermission(workspace, caller, "token:manage")) {
    throw new ApiError(403, "admin_required", "You are not an administrator of the organization selected for this connection.");
  }
  const limited = await adapters.limit(workspace.id, actor, "host-api", 60);
  if (limited) throw new ApiError(429, "rate_limited", "Too many requests. Try again later.", limited.retryAfter);
  return { workspaceId: workspace.id, tokenId: actor, scopes: [...API_TOKEN_SCOPES] };
}
