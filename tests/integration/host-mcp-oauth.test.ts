import { createHash } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SERVER, REASON_TO_SKIP, makeWorkspace, makeRoom, dropWorkspaces } from "./support/project";
// Real MCP handlers, scopes, workspace queries, lifecycle SQL and actor buckets.
// Fake verified OAuth claims and live Clerk membership; no Clerk provider calls.
const mock = vi.hoisted(() => ({ verify: vi.fn(), members: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@clerk/nextjs/server", () => ({ verifyToken: mock.verify,
  clerkClient: async () => ({ jwks: { getJwks: async () => ({ keys: [{ kid: "ins_test" }] }) }, organizations: { getOrganizationMembershipList: mock.members } }) }));
vi.mock("@/lib/db", () => ({ db: () => SERVER }));
vi.mock("@/lib/env", () => ({ env: () => ({ APP_URL: "https://askone.example", API_TOKEN_PEPPER: "integration-only-pepper-".repeat(3),
  NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY: `pk_test_${Buffer.from("clerk.example$").toString("base64")}`, CLERK_SECRET_KEY: "sk_test_fake" }) }));
vi.mock("@/lib/api-entitlements", () => ({ apiEntitlements: async () => ({ planName: "Premium", openRoomLimit: 10, participantCap: 1000, branding: false, aiQuestionLimit: 1000 }) }));
import { POST } from "@/app/api/mcp/route";
import { GET as rest } from "@/app/api/v1/rooms/route";

const workspaces: string[] = [];
afterEach(async () => { await dropWorkspaces(workspaces.splice(0)); vi.resetAllMocks(); });
async function fixture() {
  const workspace = await makeWorkspace(); workspaces.push(workspace.id);
  mock.verify.mockResolvedValue({ sub: "user_oauth", client_id: "client_oauth", org_id: workspace.clerkOrgId,
    iss: "https://clerk.example", aud: "https://askone.example/api/mcp", exp: Math.floor(Date.now() / 1000) + 3600,
    scope: "openid profile email user:org:read" });
  mock.members.mockImplementation(async ({ organizationId, userId }: { organizationId: string; userId: string[] }) => ({
    data: [{ role: "org:admin", organization: { id: organizationId }, publicUserData: { userId: userId[0] } }],
  }));
  return { workspace, room: await makeRoom(workspace.id) };
}
// JWT-shaped with a kid Clerk's (mocked) key list knows: the verifier gates on it.
const FAKE_JWT = `${Buffer.from(JSON.stringify({ alg: "RS256", typ: "at+jwt", kid: "ins_test" })).toString("base64url")}.e30.sig`;
function request(name: string, args: unknown = {}) {
  return new Request("https://askone.example/api/mcp", { method: "POST", headers: {
    Authorization: `Bearer ${FAKE_JWT}`, "Content-Type": "application/json", Accept: "application/json, text/event-stream",
  }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }) });
}

describe.skipIf(!!REASON_TO_SKIP)("host MCP OAuth against development Postgres", () => {
  it("scopes reads and writes to the token organization; foreign rooms equal missing rooms", async () => {
    const a = await fixture();
    const b = await makeWorkspace(); workspaces.push(b.id);
    const foreignRoom = await makeRoom(b.id);
    const list = await (await POST(request("list_rooms"))).json();
    expect(list.result.structuredContent.rooms.map((row: { code: string }) => row.code)).toEqual([a.room.code]);
    for (const name of ["get_room_qa", "get_survey_results", "close_room", "open_room"]) {
      const foreign = await (await POST(request(name, { code: foreignRoom.code }))).json();
      const missing = await (await POST(request(name, { code: "ZZZZZZ" }))).json();
      expect(foreign).toEqual(missing); expect(foreign.result.isError).toBe(true);
      expect(JSON.parse(foreign.result.content[0].text).error.code).toBe("not_found");
    }
    const close = await (await POST(request("close_room", { code: a.room.code }))).json();
    expect(close.result.isError).toBe(false); expect(close.result.structuredContent.room.status).toBe("closed");
    const other = await SERVER.from("rooms").select("status").eq("id", foreignRoom.id).single();
    expect(other.error).toBeNull(); expect(other.data?.status).toBe("open");
    expect((await rest(new Request("https://askone.example/api/v1/rooms", {
      headers: { Authorization: `Bearer ${FAKE_JWT}` },
    }))).status).toBe(401);
  });
  it("persists the OAuth pair's 60/minute bucket without storing raw identity", async () => {
    const a = await fixture();
    const actor = JSON.stringify(["oauth", "client_oauth", "user_oauth"]);
    const filled = await SERVER.from("action_limits").insert({ workspace_id: a.workspace.id,
      actor_hash: createHash("sha256").update(actor).digest("hex"), surface: "host-api", hits: 60 });
    expect(filled.error).toBeNull();
    const response = await POST(request("list_rooms"));
    expect(response.status).toBe(429); expect(Number(response.headers.get("Retry-After"))).toBeGreaterThan(0);
    const rows = await SERVER.from("action_limits").select("actor_hash").eq("workspace_id", a.workspace.id);
    expect(rows.error).toBeNull(); expect(JSON.stringify(rows.data)).not.toMatch(/user_oauth|client_oauth/);
    const claims = await mock.verify.mock.results[0].value;
    mock.verify.mockResolvedValue({ ...claims, client_id: "client_other" });
    expect((await POST(request("list_rooms"))).status).toBe(200);
  });
  it("persists admission attempts for refused members and stops Clerk lookups at the limit", async () => {
    const a = await fixture();
    mock.members.mockResolvedValue({ data: [] });
    expect((await POST(request("list_rooms"))).status).toBe(403);
    const rows = await SERVER.from("action_limits").select("actor_hash,surface,hits").eq("workspace_id", a.workspace.id);
    expect(rows.error).toBeNull();
    expect(rows.data).toEqual([{ actor_hash: createHash("sha256").update(JSON.stringify(["oauth-admission", "user_oauth"])).digest("hex"),
      surface: "mcp-oauth-admission", hits: 1 }]);
    const filled = await SERVER.from("action_limits").update({ hits: 60 }).eq("workspace_id", a.workspace.id).eq("surface", "mcp-oauth-admission");
    expect(filled.error).toBeNull();
    const response = await POST(request("list_rooms"));
    expect(response.status).toBe(429); expect(Number(response.headers.get("Retry-After"))).toBeGreaterThan(0);
    expect(mock.members).toHaveBeenCalledTimes(1);
    // A freshly registered client is the same person: still refused before Clerk.
    const claims = await mock.verify.mock.results[0].value;
    mock.verify.mockResolvedValue({ ...claims, client_id: "client_registered_later" });
    expect((await POST(request("list_rooms"))).status).toBe(429);
    expect(mock.members).toHaveBeenCalledTimes(1);
  });
});
