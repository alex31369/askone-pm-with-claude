"use server";
import { z } from "zod";
import { ApiError } from "@/lib/api-contract";
import { requireWorkspaceAccess } from "@/lib/authz";
import { listApiTokens, mintApiToken, revokeApiToken, type TokenSummary } from "@/lib/api-tokens";
import { currentWorkspace } from "@/lib/rooms";
import { assertSameOrigin } from "@/lib/request";
import { rateLimit } from "@/lib/rate-limit";

export type TokenState = {
  error?: string;
  retryAfter?: number;
  plaintext?: string;
  success?: string;
  tokens?: TokenSummary[];
};
async function tokenContext(mutation = true) {
  if (mutation) await assertSameOrigin();
  const current = await currentWorkspace();
  if (!current) throw new ApiError(401, "signed_out", "Sign in to manage API tokens.");
  requireWorkspaceAccess(current.workspace, current.caller, "token:manage");
  if (mutation) {
    const limited = await rateLimit(current.workspace.id, current.caller.userId, "tokens", 10);
    if (limited) throw new ApiError(429, "rate_limited", limited.error, limited.retryAfter);
  }
  return current;
}
function failure(error: unknown): TokenState {
  if (error instanceof ApiError) return { error: error.message, retryAfter: error.retryAfter };
  if (error instanceof z.ZodError) return { error: "Enter a name of 1–80 characters without control characters." };
  return { error: "Could not complete the token change. Reopen the organization profile to check its status." };
}
export async function loadApiTokens(): Promise<TokenState> {
  try {
    const { workspace, caller } = await tokenContext(false);
    return { tokens: await listApiTokens(workspace, caller) };
  } catch (error) { return failure(error); }
}
export async function createToken(form: FormData): Promise<TokenState> {
  try {
    const { workspace, caller } = await tokenContext();
    const plaintext = await mintApiToken(workspace, caller, { id: form.get("id"), name: form.get("name"), scopes: form.getAll("scopes") });
    return { plaintext };
  } catch (error) { return failure(error); }
}
export async function revokeToken(form: FormData): Promise<TokenState> {
  try {
    const { workspace, caller } = await tokenContext();
    await revokeApiToken(workspace, caller, z.uuid().parse(form.get("id")));
    return { success: "Token revoked." };
  } catch (error) { return failure(error); }
}
