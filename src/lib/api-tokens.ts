import "server-only";
import { z } from "zod";
import { requireWorkspaceAccess, type Caller, type WorkspaceRef } from "./authz";
import { ApiError, mintTokenInput } from "./api-contract";
import { matchesApiToken, newApiToken, parseApiToken } from "./api-token-crypto";
import { db } from "./db";
import { env } from "./env";
import type { SeenCaller } from "./mcp-call-log";
import { rateLimit } from "./rate-limit";

export type ApiPrincipal = { workspaceId: string; tokenId: string; scopes: string[] };
export type TokenSummary = { id: string; name: string; kid: string; scopes: string[]; created_at: string; last_used_at: string | null; revoked_at: string | null };
const SUMMARY = "id,name,kid,scopes,created_at,last_used_at,revoked_at";

export function requireApiWrite(principal: ApiPrincipal) {
  if (!principal.scopes.includes("rooms:write")) throw new ApiError(403, "insufficient_scope",
    "This token is read-only. Create a new API token in your organization's API tokens page to change rooms.");
}

export async function listApiTokens(workspace: WorkspaceRef, caller: Caller): Promise<TokenSummary[]> {
  requireWorkspaceAccess(workspace, caller, "token:manage");
  const { data, error } = await db().from("api_tokens").select(SUMMARY)
    .eq("workspace_id", workspace.id).is("revoked_at", null).order("created_at", { ascending: false });
  if (error) throw error;
  return data;
}

export async function mintApiToken(workspace: WorkspaceRef, caller: Caller, input: unknown) {
  requireWorkspaceAccess(workspace, caller, "token:manage");
  const parsed = mintTokenInput.parse(input);
  const token = newApiToken(workspace.id, env().API_TOKEN_PEPPER);
  const { error } = await db().from("api_tokens").insert({
    id: parsed.id, workspace_id: workspace.id, name: parsed.name, scopes: parsed.scopes,
    kid: token.kid, hash: token.hash,
  });
  // A retried action must never mint a second credential or reveal the first.
  if (error?.code === "23505") throw new ApiError(409, "already_created", "This token was already created. If you missed its secret, revoke it and create another.");
  if (error) throw error;
  return token.plaintext;
}

export async function revokeApiToken(workspace: WorkspaceRef, caller: Caller, tokenId: string) {
  requireWorkspaceAccess(workspace, caller, "token:manage");
  const id = z.uuid().parse(tokenId);
  const { data, error } = await db().from("api_tokens").select("id")
    .eq("workspace_id", workspace.id).eq("id", id).maybeSingle();
  if (error) throw error;
  if (!data) throw new ApiError(404, "not_found", "Not found.");
  const result = await db().from("api_tokens").update({ revoked_at: new Date().toISOString() })
    .eq("workspace_id", workspace.id).eq("id", id).is("revoked_at", null);
  if (result.error) throw result.error;
}

/** Bearer authorization never reads a session, cookie or caller-supplied workspace.
 *  `seen` hears the token once it has matched, so the usage log can name a
 *  caller refused afterwards for scope or rate. */
export async function requireApiToken(request: Request, seen?: SeenCaller): Promise<ApiPrincipal> {
  const token = parseApiToken(request.headers.get("authorization"));
  const invalid = () => new ApiError(401, "invalid_token", "A valid API token is required.");
  if (!token) throw invalid();
  const { data, error } = await db().from("api_tokens").select("id,workspace_id,hash,scopes,revoked_at")
    .eq("kid", token.kid).maybeSingle();
  if (error) throw error;
  // Compare even for missing/revoked kids; this is not a timing claim about SQL.
  const matches = matchesApiToken(data?.workspace_id ?? "", token.secret, data?.hash ?? "0".repeat(64), env().API_TOKEN_PEPPER);
  if (!data || !matches || data.revoked_at !== null) throw invalid();
  seen?.({ auth: "api_token", workspaceId: data.workspace_id, tokenId: data.id });
  if (!data.scopes.includes("rooms:read")) throw new ApiError(403, "insufficient_scope", "The rooms:read scope is required.");
  const limited = await rateLimit(data.workspace_id, data.id, "host-api", 60);
  if (limited) throw new ApiError(429, "rate_limited", "Too many requests. Try again later.", limited.retryAfter);
  const now = new Date();
  const touched = await db().from("api_tokens").update({ last_used_at: now.toISOString() }).eq("id", data.id)
    .is("revoked_at", null).or(`last_used_at.is.null,last_used_at.lt.${new Date(now.getTime() - 60_000).toISOString()}`);
  if (touched.error) throw touched.error;
  return { workspaceId: data.workspace_id, tokenId: data.id, scopes: data.scopes };
}
