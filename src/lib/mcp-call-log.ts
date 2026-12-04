import "server-only";
import { createHmac } from "node:crypto";
import { after } from "next/server";
import { responseOutcome } from "./api-contract";
import { db } from "./db";
import { env } from "./env";

/* The MCP and API usage log (owner, `2026-10-07`): one `mcp_calls` row per
   request that reaches a handler on `/api/mcp`, `/api/chatgpt/mcp` and
   `/api/v1/**`, refused ones included. Every surface goes through
   `recordMcpCall`, so the three cannot drift in what they record.

   It never slows, breaks or changes a response. The row is written by Next's
   `after()`, which runs once the response has been sent (on Netlify through the
   runtime's `waitUntil`); building it does no I/O and no hashing before the
   reply. A write that fails is counted and dropped, never thrown. Outside a
   request scope (a test calling a handler directly) `after()` throws, and that
   call is counted as unscheduled and not written.

   What it records about the caller is what the auth functions reported as
   they established it (`seen`), so a request refused after identification
   still says who it was. Never stored: tool arguments, room content, IP
   addresses, tokens, ChatGPT's raw `openai/subject`, emails or names. */

export type McpCallSource = "host_mcp" | "chatgpt_mcp" | "rest_api";
export type McpCallAuth = "api_token" | "oauth" | "anonymous" | "none";

/** What an auth function knows about the caller the moment it knows it. */
export type CallerSeen =
  | { auth: "api_token"; workspaceId: string; tokenId: string }
  | { auth: "oauth"; userId: string; clientId: string; orgId: string | null; workspaceId: string | null };
export type SeenCaller = (who: CallerSeen) => void;

/** Lifetime counters for this server instance; read by tests and logs. */
export const mcpCallLogStats = { scheduled: 0, unscheduled: 0, written: 0, failed: 0 };

const METHOD_MAX = 200;
const TOOL_MAX = 100;
const CLIENT_MAX = 200;

/** Client-supplied text, made safe to keep: control characters out, bounded. */
function clip(value: string | null | undefined, max: number): string | null {
  const clean = value?.replace(/\p{Cc}/gu, " ").trim();
  return clean ? clean.slice(0, max) : null;
}

/** The countable caller for OAuth users and ChatGPT users: a keyed hash under
 *  its own purpose label, so it is neither the Clerk id nor the anonymous
 *  workspace's own `zoom_user_hash` (which the privacy page promises is deleted
 *  with the workspace), and nobody without the pepper can recompute it. */
export function mcpCallActor(kind: "oauth" | "chatgpt", value: string, pepper: string): string {
  const key = createHmac("sha256", pepper).update("askone/mcp-calls/actor/v1").digest();
  return createHmac("sha256", key).update(`${kind}:${value}`).digest("hex");
}

export class McpCall {
  private readonly started = performance.now();
  auth: McpCallAuth = "none";
  method: string;
  toolName: string | null = null;
  workspaceId: string | null = null;
  clerkUserId: string | null = null;
  clerkOrgId: string | null = null;
  client: string | null;
  /** Set where a reply's status does not carry the outcome: a tool that
   *  failed inside a 200, a batch refused as an invalid request. */
  outcome: string | null = null;
  private tokenId: string | null = null;
  private hashed: { kind: "oauth" | "chatgpt"; value: string } | null = null;
  private ownerHash: string | null = null;
  private clientIsOAuth = false;

  constructor(readonly source: McpCallSource, request: Request) {
    // Until a JSON-RPC method is read, the HTTP method is what we know.
    this.method = request.method;
    this.client = clip(request.headers.get("user-agent"), CLIENT_MAX);
  }

  /** Passed to `requireApiToken` / `requireMcpPrincipal`; may run twice as
   *  the OAuth path learns the workspace. */
  readonly seen: SeenCaller = who => {
    this.auth = who.auth;
    this.workspaceId = who.workspaceId ?? this.workspaceId;
    if (who.auth === "api_token") {
      this.tokenId = who.tokenId;
      return;
    }
    this.hashed = { kind: "oauth", value: who.userId };
    this.clerkUserId = who.userId;
    this.clerkOrgId = who.orgId;
    this.client = clip(who.clientId, CLIENT_MAX);
    this.clientIsOAuth = true;
  };

  /** The JSON-RPC method, once the body has been parsed. */
  rpc(method: string) {
    this.method = clip(method, METHOD_MAX) ?? this.method;
  }

  /** MCP `initialize`'s self-description; an OAuth client id outranks it. */
  clientInfo(name: string, version: string) {
    if (!this.clientIsOAuth) this.client = clip(`${name}/${version}`, CLIENT_MAX) ?? this.client;
  }

  tool(name: string) {
    this.toolName = clip(name, TOOL_MAX);
  }

  /** A ChatGPT request admitted from OpenAI's ranges: no account. */
  anonymous() {
    this.auth = "anonymous";
  }

  /** The ChatGPT user, by their uid (`chatgpt:<subject>`) and the anonymous
   *  workspace's hash. Neither is stored as given: the uid is hashed into
   *  `actor` after the response, the owner hash only locates `workspace_id`. */
  chatgptUser(uid: string, ownerHash: string) {
    this.auth = "anonymous";
    this.hashed = { kind: "chatgpt", value: uid };
    this.ownerHash = ownerHash;
  }

  /** Schedule the row and hand back the response untouched. */
  finish(response: Response, outcome?: string): Response {
    const status = response.status;
    const resolved = outcome ?? this.outcome ?? responseOutcome(response) ?? (status < 400 ? "ok" : `http_${status}`);
    const durationMs = Math.max(0, Math.round(performance.now() - this.started));
    const snapshot: McpCallRow = {
      source: this.source, auth: this.auth, method: this.method, toolName: this.toolName,
      workspaceId: this.workspaceId, tokenId: this.tokenId, hashed: this.hashed, ownerHash: this.ownerHash,
      clerkUserId: this.clerkUserId, clerkOrgId: this.clerkOrgId, client: this.client,
      status, outcome: resolved.slice(0, 64), durationMs,
    };
    try {
      after(() => writeMcpCall(snapshot));
      mcpCallLogStats.scheduled += 1;
    } catch {
      mcpCallLogStats.unscheduled += 1;
    }
    return response;
  }
}

type McpCallRow = {
  source: McpCallSource; auth: McpCallAuth; method: string; toolName: string | null; workspaceId: string | null;
  tokenId: string | null; hashed: { kind: "oauth" | "chatgpt"; value: string } | null; ownerHash: string | null;
  clerkUserId: string | null; clerkOrgId: string | null; client: string | null;
  status: number; outcome: string; durationMs: number;
};

async function writeMcpCall(row: McpCallRow) {
  try {
    const actor = row.auth === "api_token" ? row.tokenId
      : row.hashed ? mcpCallActor(row.hashed.kind, row.hashed.value, env().API_TOKEN_PEPPER) : null;
    const { error } = await db().rpc("log_mcp_call", {
      p_source: row.source, p_auth: row.auth, p_method: row.method, p_status: row.status,
      p_outcome: row.outcome, p_duration_ms: row.durationMs,
      p_tool_name: row.toolName ?? undefined, p_workspace_id: row.workspaceId ?? undefined,
      p_actor: actor ?? undefined, p_clerk_user_id: row.clerkUserId ?? undefined,
      p_clerk_org_id: row.clerkOrgId ?? undefined, p_client: row.client ?? undefined,
      p_owner_hash: row.ownerHash ?? undefined,
    });
    if (error) throw error;
    mcpCallLogStats.written += 1;
  } catch (error) {
    mcpCallLogStats.failed += 1;
    // A code, never the row: it may name a workspace, a token or a user.
    const code = error && typeof error === "object" && "code" in error ? String(error.code) : "unknown";
    console.error("mcp-call-log write failed", code);
  }
}

/** Run one request's handler and log it, whatever it returns or throws. */
export async function recordMcpCall(source: McpCallSource, request: Request,
  handle: (call: McpCall) => Promise<Response> | Response, describe?: (call: McpCall) => void): Promise<Response> {
  const call = new McpCall(source, request);
  describe?.(call);
  let response: Response;
  try {
    response = await handle(call);
  } catch (error) {
    call.finish(new Response(null, { status: 500 }), "unhandled_error");
    throw error;
  }
  return call.finish(response);
}

/** A REST request: the HTTP method and route pattern are its method, and the
 *  operation it performs is named after the MCP tool that does the same. */
export function restCall(request: Request, pattern: string, tool: string | null,
  handle: (call: McpCall) => Promise<Response> | Response): Promise<Response> {
  return recordMcpCall("rest_api", request, handle, call => {
    call.method = `${request.method} ${pattern}`;
    call.toolName = tool;
  });
}
