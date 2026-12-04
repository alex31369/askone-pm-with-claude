import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Tables } from "@/lib/database.types";
import { SERVER, REASON_TO_SKIP, makeWorkspace, makeRoom, dropWorkspaces, publicClient, publicKeyPreflight } from "./support/project";

// Real: the three surfaces' route handlers, API-token crypto and lookups, the
// OAuth path after verification, the ChatGPT handler, `log_mcp_call` and the
// table's constraints on development Postgres. Fake: Clerk's verifier and
// membership (as host-mcp-oauth does), Clerk billing features, the ChatGPT
// caller check (any-caller mode, as the plugin's own tests run it), and Next's
// `after()`, which is captured so the test can prove the row is written only
// once the response exists and then run the write itself.
const mock = vi.hoisted(() => ({ verify: vi.fn(), members: vi.fn(), deferred: [] as Array<() => unknown>,
  pepper: "integration-only-pepper-".repeat(3) }));
vi.mock("server-only", () => ({}));
vi.mock("next/server", async importOriginal => ({ ...await importOriginal<typeof import("next/server")>(),
  after: (task: () => unknown) => { mock.deferred.push(task); } }));
vi.mock("@clerk/nextjs/server", () => ({ verifyToken: mock.verify,
  clerkClient: async () => ({ jwks: { getJwks: async () => ({ keys: [{ kid: "ins_test" }] }) }, organizations: { getOrganizationMembershipList: mock.members } }) }));
vi.mock("@/lib/db", () => ({ db: () => SERVER }));
vi.mock("@/lib/env", () => ({ env: () => ({ APP_URL: "https://askone.example", API_TOKEN_PEPPER: mock.pepper,
  NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY: `pk_test_${Buffer.from("clerk.example$").toString("base64")}`, CLERK_SECRET_KEY: "sk_test_fake",
  CHATGPT_PLUGIN_ENABLED: "1", CHATGPT_PLUGIN_ANY_CALLER: "1", TRUSTED_CLIENT_IP_HEADER: "" }) }));
vi.mock("@/lib/api-entitlements", () => ({ apiEntitlements: async () => ({ planName: "Premium", openRoomLimit: 10, participantCap: 1000, branding: false, aiQuestionLimit: 1000 }) }));
import { mintApiToken } from "@/lib/api-tokens";
import { hashZoomUser } from "@/lib/zoom-host-crypto";
import { McpCall, mcpCallLogStats } from "@/lib/mcp-call-log";
import { POST as mcp, GET as mcpGet } from "@/app/api/mcp/route";
import { POST as chatgpt } from "@/app/api/chatgpt/mcp/route";
import { GET as restRooms } from "@/app/api/v1/rooms/route";

type Row = Tables<"mcp_calls">;
const workspaces: string[] = [];
const logged: number[] = [];

/** Run what `after()` was handed, as Next does once the response is sent. */
async function flush() {
  for (const task of mock.deferred.splice(0)) await task();
}
async function rows(column: "client" | "workspace_id", value: string): Promise<Row[]> {
  const { data, error } = await SERVER.from("mcp_calls").select("*").eq(column, value).order("id");
  expect(error).toBeNull();
  logged.push(...data!.map(row => row.id));
  return data!;
}

beforeEach(() => { mock.deferred.length = 0; });
afterEach(async () => {
  if (logged.length) expect((await SERVER.from("mcp_calls").delete().in("id", logged.splice(0))).error).toBeNull();
  await dropWorkspaces(workspaces.splice(0));
  vi.resetAllMocks();
});

async function tokenFixture() {
  const ws = await makeWorkspace(); workspaces.push(ws.id);
  const workspace = { id: ws.id, kind: "organization", clerk_org_id: ws.clerkOrgId };
  const id = randomUUID();
  const token = await mintApiToken(workspace, { userId: `user_${randomUUID()}`, orgId: ws.clerkOrgId, orgRole: "org:admin" }, { id, name: "Usage log" });
  await makeRoom(ws.id);
  return { workspace: ws, token, tokenId: id };
}
function rpc(url: string, body: unknown, headers: Record<string, string>) {
  return new Request(url, { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", ...headers },
    body: JSON.stringify(body) });
}
const call = (method: string, params?: unknown, id = 1) => ({ jsonrpc: "2.0", id, method, ...(params ? { params } : {}) });
const FAKE_JWT = `${Buffer.from(JSON.stringify({ alg: "RS256", typ: "at+jwt", kid: "ins_test" })).toString("base64url")}.e30.sig`;

describe.skipIf(!!REASON_TO_SKIP)("the MCP and API usage log against development Postgres", () => {
  it("logs a host MCP call with an API token, after the response, by token id and the organization", async () => {
    const a = await tokenFixture();
    const agent = `usage-log-test/${randomUUID()}`;
    const headers = { Authorization: `Bearer ${a.token}`, "User-Agent": agent };
    const init = await mcp(rpc("https://askone.example/api/mcp", call("initialize", { protocolVersion: "2025-06-18", capabilities: {},
      clientInfo: { name: "inspector", version: "9.9" } }), headers));
    expect(init.status).toBe(200);
    const list = await (await mcp(rpc("https://askone.example/api/mcp", call("tools/call", { name: "list_rooms", arguments: {} }), headers))).json();
    expect(list.result.isError).toBe(false);
    // Nothing is written while the request is being answered.
    expect(await rows("workspace_id", a.workspace.id)).toEqual([]);
    await flush();
    const written = await rows("workspace_id", a.workspace.id);
    expect(written.map(({ source, auth, method, tool_name, status, outcome, actor, clerk_user_id, clerk_org_id, client }) =>
      ({ source, auth, method, tool_name, status, outcome, actor, clerk_user_id, clerk_org_id, client }))).toEqual([
      { source: "host_mcp", auth: "api_token", method: "initialize", tool_name: null, status: 200, outcome: "ok", actor: a.tokenId,
        clerk_user_id: null, clerk_org_id: a.workspace.clerkOrgId, client: "inspector/9.9" },
      { source: "host_mcp", auth: "api_token", method: "tools/call", tool_name: "list_rooms", status: 200, outcome: "ok", actor: a.tokenId,
        clerk_user_id: null, clerk_org_id: a.workspace.clerkOrgId, client: agent },
    ]);
    for (const row of written) {
      expect(row.duration_ms).toBeGreaterThanOrEqual(0);
      expect(JSON.stringify(row)).not.toContain(a.token.split(".")[1]);
    }
  });

  it("logs an OAuth caller with the Clerk user and organization ids and a hashed actor", async () => {
    const ws = await makeWorkspace(); workspaces.push(ws.id);
    await makeRoom(ws.id);
    const clientId = `client_${randomUUID()}`;
    mock.verify.mockResolvedValue({ sub: "user_oauth", client_id: clientId, org_id: ws.clerkOrgId,
      iss: "https://clerk.example", aud: "https://askone.example/api/mcp", exp: Math.floor(Date.now() / 1000) + 3600,
      scope: "openid profile email user:org:read" });
    mock.members.mockImplementation(async ({ organizationId, userId }: { organizationId: string; userId: string[] }) => ({
      data: [{ role: "org:admin", organization: { id: organizationId }, publicUserData: { userId: userId[0] } }],
    }));
    const response = await mcp(rpc("https://askone.example/api/mcp", call("tools/call", { name: "list_rooms", arguments: {} }),
      { Authorization: `Bearer ${FAKE_JWT}` }));
    expect(response.status).toBe(200);
    await flush();
    const [row] = await rows("workspace_id", ws.id);
    expect(row).toMatchObject({ source: "host_mcp", auth: "oauth", method: "tools/call", tool_name: "list_rooms", status: 200,
      outcome: "ok", clerk_user_id: "user_oauth", clerk_org_id: ws.clerkOrgId, client: clientId });
    // The countable actor is a keyed hash, never the Clerk id itself.
    expect(row.actor).toMatch(/^[0-9a-f]{64}$/);
    expect(row.actor).not.toContain("user_oauth");
  });

  it("logs a ChatGPT call anonymously: a hashed user, the workspace found by its hash, no Clerk id, no raw subject", async () => {
    const subject = `v1/usage-${randomUUID()}`;
    const ownerHash = hashZoomUser(`chatgpt:${subject}`, mock.pepper);
    const created = await SERVER.from("workspaces").insert({ kind: "zoom", zoom_user_hash: ownerHash }).select("id").single();
    expect(created.error).toBeNull(); workspaces.push(created.data!.id);
    const agent = `usage-log-chatgpt/${randomUUID()}`;
    const listed = await chatgpt(rpc("https://askone.example/api/chatgpt/mcp", call("tools/list"), { "User-Agent": agent }));
    expect(listed.status).toBe(200);
    const results = await (await chatgpt(rpc("https://askone.example/api/chatgpt/mcp",
      call("tools/call", { name: "get_results", arguments: {}, _meta: { "openai/subject": subject } }), { "User-Agent": agent }))).json();
    expect(results.result.structuredContent).toEqual({ status: "no_room" });
    await flush();
    const written = await rows("client", agent);
    expect(written).toHaveLength(2);
    expect(written[0]).toMatchObject({ source: "chatgpt_mcp", auth: "anonymous", method: "tools/list", tool_name: null,
      status: 200, outcome: "ok", actor: null, workspace_id: null, clerk_user_id: null, clerk_org_id: null });
    expect(written[1]).toMatchObject({ source: "chatgpt_mcp", auth: "anonymous", method: "tools/call", tool_name: "get_results",
      status: 200, outcome: "no_room", workspace_id: created.data!.id, clerk_user_id: null, clerk_org_id: null });
    expect(written[1].actor).toMatch(/^[0-9a-f]{64}$/);
    // Not the subject, not the uid, and not the workspace's own hash, which is
    // deleted with the workspace while this row stays 13 months.
    expect(written[1].actor).not.toBe(ownerHash);
    for (const row of written) expect(JSON.stringify(row)).not.toMatch(new RegExp(`${subject}|chatgpt:|${ownerHash}`));
  });

  it("logs a REST call from the askone-mcp package by route pattern, operation and client", async () => {
    const a = await tokenFixture();
    const response = await restRooms(new Request("https://askone.example/api/v1/rooms", {
      headers: { Authorization: `Bearer ${a.token}`, "User-Agent": "askone-mcp/1.2.3" } }));
    expect(response.status).toBe(200);
    await flush();
    expect(await rows("workspace_id", a.workspace.id)).toMatchObject([{ source: "rest_api", auth: "api_token",
      method: "GET /api/v1/rooms", tool_name: "list_rooms", status: 200, outcome: "ok", actor: a.tokenId,
      clerk_user_id: null, clerk_org_id: a.workspace.clerkOrgId, client: "askone-mcp/1.2.3" }]);
  });

  it("logs refusals with the identity known when refused: no token, a bad token, an unknown tool, a batch, a probe", async () => {
    const a = await tokenFixture();
    const agent = `usage-log-refusals/${randomUUID()}`;
    const ua = { "User-Agent": agent };
    const bad = `ask_${"A".repeat(16)}.${"B".repeat(43)}`;
    expect((await mcp(rpc("https://askone.example/api/mcp", call("tools/list"), ua))).status).toBe(401);
    expect((await restRooms(new Request("https://askone.example/api/v1/rooms", { headers: { Authorization: `Bearer ${bad}`, ...ua } }))).status).toBe(401);
    expect((await mcpGet(new Request("https://askone.example/api/mcp", { headers: ua }))).status).toBe(401);
    expect((await mcp(rpc("https://askone.example/api/mcp", [call("ping")], ua))).status).toBe(401);
    const tokenHeaders = { Authorization: `Bearer ${a.token}`, ...ua };
    const unknown = await (await mcp(rpc("https://askone.example/api/mcp", call("tools/call", { name: "no_such_tool", arguments: {} }), tokenHeaders))).json();
    expect(unknown.error).toEqual({ code: -32602, message: "Unknown tool" });
    expect((await mcp(rpc("https://askone.example/api/mcp", [call("ping")], tokenHeaders))).status).toBe(400);
    const missing = await (await mcp(rpc("https://askone.example/api/mcp", call("tools/call", { name: "get_room_qa", arguments: { code: "ZZZZZZ" } }), tokenHeaders))).json();
    expect(missing.result.isError).toBe(true);
    await flush();
    const written = await rows("client", agent);
    expect(written.map(({ source, auth, method, tool_name, status, outcome, actor, workspace_id, clerk_user_id, clerk_org_id }) =>
      ({ source, auth, method, tool_name, status, outcome, actor, workspace_id, clerk_user_id, clerk_org_id }))).toEqual([
      { source: "host_mcp", auth: "none", method: "POST", tool_name: null, status: 401, outcome: "invalid_token",
        actor: null, workspace_id: null, clerk_user_id: null, clerk_org_id: null },
      { source: "rest_api", auth: "none", method: "GET /api/v1/rooms", tool_name: "list_rooms", status: 401, outcome: "invalid_token",
        actor: null, workspace_id: null, clerk_user_id: null, clerk_org_id: null },
      { source: "host_mcp", auth: "none", method: "GET", tool_name: null, status: 401, outcome: "invalid_token",
        actor: null, workspace_id: null, clerk_user_id: null, clerk_org_id: null },
      { source: "host_mcp", auth: "none", method: "POST", tool_name: null, status: 401, outcome: "invalid_token",
        actor: null, workspace_id: null, clerk_user_id: null, clerk_org_id: null },
      { source: "host_mcp", auth: "api_token", method: "tools/call", tool_name: "no_such_tool", status: 200, outcome: "unknown_tool",
        actor: a.tokenId, workspace_id: a.workspace.id, clerk_user_id: null, clerk_org_id: a.workspace.clerkOrgId },
      { source: "host_mcp", auth: "api_token", method: "POST", tool_name: null, status: 400, outcome: "batch_unsupported",
        actor: a.tokenId, workspace_id: a.workspace.id, clerk_user_id: null, clerk_org_id: a.workspace.clerkOrgId },
      { source: "host_mcp", auth: "api_token", method: "tools/call", tool_name: "get_room_qa", status: 200, outcome: "not_found",
        actor: a.tokenId, workspace_id: a.workspace.id, clerk_user_id: null, clerk_org_id: a.workspace.clerkOrgId },
    ]);
    // Neither the bad token nor the good one is anywhere in what was kept.
    for (const row of written) expect(JSON.stringify(row)).not.toMatch(/ask_|B{43}/);
  });

  it("drops a failed write without touching the response, and counts it", async () => {
    const before = mcpCallLogStats.failed;
    // An actor the table refuses stands in for any database failure: the row
    // is rejected by its check constraint, after the reply already went out.
    const logCall = new McpCall("host_mcp", new Request("https://askone.example/api/mcp", { method: "POST" }));
    logCall.seen({ auth: "api_token", workspaceId: randomUUID(), tokenId: "not-a-token-id" });
    const response = new Response("{}", { status: 200 });
    expect(logCall.finish(response)).toBe(response);
    const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
    await flush();
    expect(mcpCallLogStats.failed).toBe(before + 1);
    expect(errors).toHaveBeenCalledWith("mcp-call-log write failed", expect.any(String));
    errors.mockRestore();
  });
});

describe.skipIf(!!REASON_TO_SKIP)("the usage log is service-only", () => {
  beforeEach(async context => {
    if (!await publicKeyPreflight()) return context.skip();
  });
  it("refuses the publishable key reads, writes and the logging function, against a real row", async () => {
    const agent = `usage-log-denial/${randomUUID()}`;
    const seeded = await SERVER.rpc("log_mcp_call", { p_source: "rest_api", p_auth: "none", p_method: "GET /api/v1/rooms",
      p_status: 401, p_outcome: "invalid_token", p_duration_ms: 1, p_client: agent });
    expect(seeded.error).toBeNull();
    const visible = await rows("client", agent);
    expect(visible, "denial must be tested against an actual row").toHaveLength(1);
    const anon = publicClient();
    const read = await anon.from("mcp_calls").select("*").eq("client", agent);
    expect(read.error?.code).toBe("42501"); expect(read.data).toBeNull();
    const write = await anon.from("mcp_calls").insert({ source: "rest_api", auth: "none", method: "GET", status: 200, outcome: "ok", duration_ms: 0 });
    expect(write.error?.code).toBe("42501");
    const rpc = await anon.rpc("log_mcp_call", { p_source: "rest_api", p_auth: "none", p_method: "GET", p_status: 200, p_outcome: "ok", p_duration_ms: 0 });
    expect(rpc.error?.code).toBe("42501");
  });
});
