import { randomUUID } from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database.types";
import { createPublicKeyPreflight } from "./public-key-preflight";

/* What the integration suite makes real: the development Supabase project, with
   the migrations already applied to it. What it fakes: identity — a "Clerk user
   id" here is a string nobody ever signed in as.

   Every test owns its workspaces and deletes them at the end; deleting a
   workspace cascades to its rooms, participants, questions and votes, so the
   suite never touches a row it did not create. */

if (process.env.CI && (!process.env.SUPABASE_URL || !process.env.SUPABASE_SECRET_KEY)) {
  throw new Error("CI requires the development/test Supabase URL and service credential.");
}
export const SERVER = client(process.env.SUPABASE_SECRET_KEY);

/** The key a browser would hold if we ever gave one out. RLS must deny it
 *  everything. */
export const PUBLIC_KEY = process.env.SUPABASE_PUBLISHABLE_KEY;

export const REASON_TO_SKIP = !process.env.SUPABASE_URL
  ? "SUPABASE_URL is not set — see .env.example"
  : !process.env.SUPABASE_SECRET_KEY
    ? "SUPABASE_SECRET_KEY is not set — see .env.example"
    : null;

if (REASON_TO_SKIP) {
  // A suite that skips must skip loudly.
  console.warn(`\n[integration] skipped: ${REASON_TO_SKIP}\n`);
}

function client(key: string | undefined): SupabaseClient<Database> {
  return createClient<Database>(process.env.SUPABASE_URL ?? "http://unset.invalid", key ?? "unset", {
    auth: { persistSession: false },
  });
}

export function publicClient(): SupabaseClient<Database> {
  return client(PUBLIC_KEY);
}

/** Shared by live public-permission suites, but never awaited by service-only
 * catalog checks. Vitest isolates files, so the lazy promise is cached once
 * per loaded worker/module, without a global setup failure hiding other tests.
 */
export const publicKeyPreflight = createPublicKeyPreflight({
  configured: Boolean(PUBLIC_KEY),
  probe: () => publicClient().from("rooms").select("id").limit(1),
  warn: message => console.warn(message),
});

/** A workspace nobody signed in to own, and its cleanup.
 *
 *  Member workspaces are organizations; anonymous Zoom fixtures
 *  are made in their own suite through the atomic start RPC. */
export async function makeWorkspace(): Promise<{ id: string; clerkOrgId: string }> {
  const clerkOrgId = `org_test_${randomUUID()}`;
  const { data, error } = await SERVER.from("workspaces")
    .insert({ kind: "organization", clerk_org_id: clerkOrgId })
    .select("id")
    .single();
  if (error) throw error;
  return { id: data.id, clerkOrgId };
}


/** A room through the function the app uses, so a test exercises the same
 *  quota check the product does. `limit` defaults high enough not to be the
 *  thing under test unless a test says so. */
export async function makeRoom(
  workspaceId: string,
  over: { name?: string; cap?: number; limit?: number; moderated?: boolean; moderation?: "none" | "manual" | "ai"; aiAllowance?: number } = {},
): Promise<{ id: string; code: string }> {
  const moderation = over.moderation ?? (over.moderated ? "manual" : "none");
  const { data, error } = await SERVER.rpc("open_room", {
    p_workspace_id: workspaceId,
    p_code: testCode(),
    p_name: over.name ?? "Integration room",
    p_participant_cap: over.cap ?? 100,
    p_open_limit: over.limit ?? 50,
    p_moderated: moderation !== "none",
    p_moderation: moderation,
    p_ai_allowance: moderation === "ai" ? over.aiAllowance ?? 1_000 : undefined,
  });
  if (error) throw error;
  if (!data) throw new Error("open_room returned nothing");
  return { id: data.id, code: data.code };
}

/** Close a room the way the action does, so the two dates the constraint wants
 *  are always both there. */
export async function closeRoom(roomId: string): Promise<void> {
  const { error } = await SERVER.from("rooms")
    .update({
      status: "closed",
      closed_at: new Date().toISOString(),
      purge_after: new Date(Date.now() + 30 * 86_400_000).toISOString(),
    })
    .eq("id", roomId);
  if (error) throw error;
}

export async function makeParticipant(
  roomId: string,
  tokenHash: string = fakeHash(),
): Promise<string> {
  const { data, error } = await SERVER.rpc("join_room", {
    p_room_id: roomId,
    p_token_hash: tokenHash,
  });
  if (error) throw error;
  if (!data) throw new Error("join_room returned nothing");
  return data.id;
}

/** The status a question actually landed with — what moderation turns on. */
export async function statusOf(questionId: string): Promise<string> {
  const { data, error } = await SERVER.from("questions")
    .select("status")
    .eq("id", questionId)
    .single();
  if (error) throw error;
  return data.status;
}

export async function makeQuestion(
  roomId: string,
  participantId: string | null,
  body: string,
): Promise<string> {
  const { data, error } = await SERVER.from("questions")
    .insert({ room_id: roomId, participant_id: participantId, body })
    .select("id")
    .single();
  if (error) throw error;
  return data.id;
}

export async function dropWorkspaces(ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  const { error } = await SERVER.from("workspaces").delete().in("id", ids);
  if (error) throw error;
}

export function fakeHash(): string {
  return randomUUID().replace(/-/g, "").padEnd(64, "0").slice(0, 64);
}

/** A code from the same alphabet the app uses, with a `T` marker so a stray row
 *  is recognisable in the dashboard. */
function testCode(): string {
  const alphabet = "ABCDEFGHJKMNPQRTUVWXYZ2346789";
  let code = "T";
  for (let i = 0; i < 5; i += 1) {
    code += alphabet[Math.floor(Math.random() * alphabet.length)];
  }
  return code;
}
