import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
const mock = vi.hoisted(() => ({ from: vi.fn(), rpc: vi.fn(), limit: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ db: () => ({ from: mock.from, rpc: mock.rpc }) }));
vi.mock("@/lib/env", () => ({ env: () => ({ API_TOKEN_PEPPER: "unit-pepper".repeat(4), APP_URL: "https://askone.example" }) }));
vi.mock("@/lib/rate-limit", () => ({ rateLimit: mock.limit }));
// Any accidental member-session import/use is an error; bearer auth stands alone.
vi.mock("@/lib/session", () => { throw new Error("Bearer routes imported Clerk"); });
import { newApiToken } from "@/lib/api-token-crypto";
import { encodeApiCursor } from "@/lib/api-contract";
import { GET as rooms, POST as createRoom } from "@/app/api/v1/rooms/route";
import { GET as qa } from "@/app/api/v1/rooms/[code]/route";
import { GET as surveys, POST as createSurvey } from "@/app/api/v1/rooms/[code]/surveys/route";
import { POST as closeRoom } from "@/app/api/v1/rooms/[code]/close/route";
import { POST as openRoom } from "@/app/api/v1/rooms/[code]/open/route";
import { POST as closeSurvey } from "@/app/api/v1/rooms/[code]/surveys/[surveyId]/close/route";
import { POST as moderateQuestion } from "@/app/api/v1/rooms/[code]/questions/[questionId]/moderate/route";
import { POST as answerQuestion } from "@/app/api/v1/rooms/[code]/questions/[questionId]/answer/route";
import { POST as mcp, GET as mcpGet } from "@/app/api/mcp/route";

const workspace = randomUUID(), roomId = randomUUID(), tokenId = randomUUID();
const token = newApiToken(workspace, "unit-pepper".repeat(4));
let tokenRow: Record<string, unknown>;
const room = { id: roomId, code: "ABC123", name: "Test room", status: "open", description: "Host note", created_at: "2026-09-20T10:00:00Z", opened_at: null, closed_at: null };
const chains: Record<string, ReturnType<typeof chain>> = {};
function chain(result: unknown) {
  const builder = { select: vi.fn(), eq: vi.fn(), is: vi.fn(), order: vi.fn(), limit: vi.fn(), or: vi.fn(), in: vi.fn(), update: vi.fn(),
    maybeSingle: vi.fn(async () => result), then: (resolve: (value: unknown) => unknown) => Promise.resolve(result).then(resolve) };
  for (const key of ["select", "eq", "is", "order", "limit", "or", "in", "update"] as const) builder[key].mockReturnValue(builder);
  return builder;
}
function request(path = "/api/v1/rooms", auth = token.plaintext) { return new Request(`https://askone.example${path}`, { headers: { Authorization: `Bearer ${auth}` } }); }
function context(code = "ABC123") { return { params: Promise.resolve({ code, surveyId: randomUUID(), questionId: randomUUID() }) }; }
function rpcRequest(method: string, params?: unknown, extra: Record<string, string> = {}, id: number | undefined = 1) {
  return new Request("https://askone.example/api/mcp", { method: "POST", headers: {
    Authorization: `Bearer ${token.plaintext}`, "Content-Type": "application/json", Accept: "application/json, text/event-stream", ...extra,
  }, body: JSON.stringify({ jsonrpc: "2.0", id, method, params }) });
}
beforeEach(() => {
  vi.clearAllMocks(); mock.limit.mockResolvedValue(null); mock.rpc.mockResolvedValue({ data: [], error: null });
  tokenRow = { id: tokenId, workspace_id: workspace, hash: token.hash, scopes: ["rooms:read"], revoked_at: null };
  mock.from.mockImplementation((table: string) => {
    const result = table === "api_tokens" ? { data: tokenRow, error: null }
      : table === "rooms" ? { data: room, error: null } : { data: [], error: null };
    return chains[table] = chain(result);
  });
});
describe("real bearer route boundary with database transport faked", () => {
  const writeRequest = (body = "{}", headers: Record<string, string> = {}, query = "") => new Request(`https://askone.example/api/v1/rooms${query}`, {
    method: "POST", headers: { Authorization: `Bearer ${token.plaintext}`, "Content-Type": "application/json", ...headers }, body,
  });
  it("denies all writes with a read-only token before any workspace/room read", async () => {
    for (const route of [createRoom, createSurvey, closeRoom, openRoom, closeSurvey, moderateQuestion, answerQuestion]) {
      const response = await route(writeRequest(), context());
      expect(response.status).toBe(403);
      expect(await response.json()).toMatchObject({ error: { code: "insufficient_scope", message: expect.stringContaining("Create a new API token") } });
    }
    expect(mock.from.mock.calls.every(([table]) => table === "api_tokens")).toBe(true);
    expect(mock.rpc).not.toHaveBeenCalled();
  });
  it("checks configured Origin, JSON type, actual UTF-8 bytes and query shape on every write", async () => {
    tokenRow.scopes = ["rooms:read", "rooms:write"];
    for (const route of [createRoom, createSurvey, closeRoom, openRoom, closeSurvey, moderateQuestion, answerQuestion]) {
      for (const [body, headers, query, status] of [
        ["{}", { Origin: "https://evil.example", Host: "evil.example" }, "", 403],
        ["{}", { "Content-Type": "text/plain" }, "", 415],
        ["{", {}, "", 400], ["{}", {}, "?extra=1", 400],
        [JSON.stringify({ name: "ą".repeat(8193) }), {}, "", 413],
      ] as const) {
        expect((await route(writeRequest(body, headers, query), context())).status).toBe(status);
      }
    }
    expect(mock.rpc).not.toHaveBeenCalled();
  });
  it("returns the same 401 for missing, wrong-secret and revoked tokens", async () => {
    const missing = await rooms(new Request("https://askone.example/api/v1/rooms"));
    const wrong = await rooms(request(undefined, `ask_${token.kid}.${"x".repeat(43)}`));
    tokenRow.revoked_at = "2026-09-20T10:00:00Z";
    const revoked = await rooms(request());
    expect([missing.status, wrong.status, revoked.status]).toEqual([401, 401, 401]);
    expect(await missing.json()).toEqual(await wrong.json());
    expect(await revoked.json()).toEqual({ error: { code: "invalid_token", message: "A valid API token is required." } });
    expect(mock.limit).not.toHaveBeenCalled();
  });
  it("enforces scope before any data read", async () => {
    tokenRow.scopes = ["other:scope"];
    expect((await qa(request(), context())).status).toBe(403);
    expect(mock.from.mock.calls.every(([table]) => table === "api_tokens")).toBe(true);
  });
  it("throttles by token with Retry-After and no Clerk or IP actor", async () => {
    mock.limit.mockResolvedValue({ retryAfter: 17 });
    const response = await rooms(request());
    expect(response.status).toBe(429); expect(response.headers.get("Retry-After")).toBe("17");
    expect(mock.limit).toHaveBeenCalledWith(workspace, tokenId, "host-api", 60);
  });
  it("maps database failures to a generic JSON error", async () => {
    mock.from.mockImplementation(() => { throw new Error("secret database detail"); });
    const response = await rooms(request());
    expect(response.status).toBe(500); expect(JSON.stringify(await response.json())).not.toContain("secret database detail");
  });
  it("refuses malformed/foreign/order-mismatched cursors and out-of-range page limits", async () => {
    for (const query of ["?limit=0", "?limit=101", "?limit=1.5", "?extra=1", "?cursor=broken"]) {
      expect((await qa(request("/api/v1/rooms/ABC123" + query), context())).status).toBe(400);
    }
    const after = JSON.stringify({ bucket: 0, pin: 0, score: -1, time: "1", id: randomUUID() });
    for (const payload of [
      { kind: "questions", room: randomUUID(), sort: "top", after },
      { kind: "questions", room: roomId, sort: "recent", after },
      { kind: "questions", room: roomId, sort: "top", after: "invalid" },
    ]) expect((await qa(request("/api/v1/rooms/ABC123?cursor=" + encodeApiCursor(payload)), context())).status).toBe(400);
    expect(mock.rpc).not.toHaveBeenCalled();
  });
  it("scopes resolution, excludes participant identity and returns only the question allowlist", async () => {
    mock.rpc.mockResolvedValue({ data: [{ id: randomUUID(), body: "<script>plain text</script>", status: "pending", pinned: false,
      vote_count: 2, answer_body: null, answered_at: null, created_at: room.created_at, display_name: "Reader",
      participant_id: "SECRET_ID", token_hash: "SECRET_HASH", cursor: {}, mine: false, voted: false }], error: null });
    const response = await qa(request(), context());
    expect(response.status).toBe(200);
    expect(chains.rooms.eq).toHaveBeenCalledWith("workspace_id", workspace);
    const body = await response.json();
    expect(body.questions[0].body).toBe("<script>plain text</script>");
    expect(JSON.stringify(body)).not.toMatch(/SECRET|participant_id|token_hash|mine|voted/);
    expect(response.headers.get("cache-control")).toContain("no-store");
  });
  it.each(["draft", "live", "closed"])("withholds the %s quiz key unless closed", async status => {
    const first = randomUUID(), second = randomUUID();
    mock.rpc.mockResolvedValue({ data: { surveys: [{ id: randomUUID(), kind: "choice", question: "Quiz", status,
      resultsPublic: false, position: 1, respondents: 2, mode: "single", correctOptionId: first,
      options: [{ id: first, label: "A", position: 1, count: 2 }, { id: second, label: "B", position: 2, count: 0 }],
      submissions: [{ participantId: "PRIVATE" }] }] }, error: null });
    const response = await surveys(request(), context());
    expect(response.status).toBe(200);
    const data = await response.json();
    expect("correct_option_id" in data.surveys[0]).toBe(status === "closed");
    expect(data.surveys[0].respondents).toBe(status === "draft" ? null : 2);
    expect(JSON.stringify(data)).not.toContain("PRIVATE");
  });
});
describe("stateless Streamable HTTP", () => {
  it("refuses all four lifecycle tools with legacy scopes before any workspace/room access", async () => {
    for (const [name, args] of [
      ["close_survey", { code: "ABC123", survey_id: randomUUID() }],
      ["moderate_question", { code: "ABC123", question_id: randomUUID(), action: "approve" }],
      ["answer_question", { code: "ABC123", question_id: randomUUID() }],
      ["open_room", { code: "ABC123" }],
    ] as const) {
      const body = await (await mcp(rpcRequest("tools/call", { name, arguments: args }))).json();
      expect(body.result.isError).toBe(true);
      expect(JSON.parse(body.result.content[0].text).error.code).toBe("insufficient_scope");
    }
    expect(mock.from.mock.calls.every(([table]) => table === "api_tokens")).toBe(true);
    expect(mock.rpc).not.toHaveBeenCalled();
  });
  it("initializes, lists tools, and calls the Q&A tool through the same reads", async () => {
    const init = await mcp(rpcRequest("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "1" } }));
    expect((await init.json()).result.protocolVersion).toBe("2025-06-18");
    expect(init.headers.get("mcp-session-id")).toBeNull();
    const list = await mcp(rpcRequest("tools/list"));
    const tools = (await list.json()).result.tools;
    expect(tools.map((tool: { name: string }) => tool.name)).toEqual(["list_rooms", "get_room_qa", "get_survey_results", "create_room", "create_survey", "close_room", "close_survey", "moderate_question", "answer_question", "open_room"]);
    expect(tools[0].inputSchema.required ?? []).toEqual([]);
    expect(tools[1].inputSchema.required).toEqual(["code"]);
    expect(tools[0].inputSchema.properties.limit).toMatchObject({ type: "integer", default: 50, minimum: 1, maximum: 100 });
    expect(tools[3].annotations).toMatchObject({ readOnlyHint: false, destructiveHint: false });
    expect(tools[4].annotations).toMatchObject({ readOnlyHint: false, destructiveHint: false });
    expect(tools[5].annotations).toMatchObject({ readOnlyHint: false, destructiveHint: true, idempotentHint: true });
    for (const index of [6, 7, 8]) expect(tools[index].annotations).toMatchObject({ readOnlyHint: false, destructiveHint: true, idempotentHint: true });
    expect(tools[9].annotations).toMatchObject({ readOnlyHint: false, destructiveHint: false, idempotentHint: true });
    const call = await mcp(rpcRequest("tools/call", { name: "get_room_qa", arguments: { code: "ABC123" } }));
    const body = await call.json();
    expect(body.result.isError).toBe(false); expect(body.result.content[0].text).toContain("# Test room — Q&A");
    expect(body.result.structuredContent).toHaveProperty("questions");
    expect(mock.rpc).toHaveBeenCalledWith("question_feed", expect.objectContaining({ p_sort: "faq", p_moderator: true }));
  });
  it("accepts native notifications with 202 and rejects foreign browser origins", async () => {
    const notification = new Request("https://askone.example/api/mcp", { method: "POST", headers: {
      Authorization: `Bearer ${token.plaintext}`, "Content-Type": "application/json", Accept: "application/json, text/event-stream",
    }, body: JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }) });
    expect((await mcp(notification)).status).toBe(202);
    expect((await mcp(rpcRequest("tools/list", undefined, { Origin: "https://evil.example" }))).status).toBe(403);
    expect((await mcpGet(request("/api/mcp"))).status).toBe(405);
  });
  it("rejects bad arguments, unknown tools, invalid versions and wrong content negotiation", async () => {
    expect((await (await mcp(rpcRequest("tools/call", { name: "write_room" }))).json()).error.code).toBe(-32602);
    expect((await (await mcp(rpcRequest("tools/call", { name: "get_room_qa", arguments: { code: "bad" } }))).json()).error.code).toBe(-32602);
    expect((await mcp(rpcRequest("tools/list", undefined, { "MCP-Protocol-Version": "unknown" }))).status).toBe(400);
    expect((await mcp(rpcRequest("tools/list", undefined, { Accept: "text/html" }))).status).toBe(406);
  });
  it("bounds actual body bytes, rejects malformed JSON and batches without executing tools", async () => {
    for (const [body, status, code] of [["{", 400, -32700], ["[]", 400, -32600], ["x".repeat(16_385), 413, "body_too_large"]] as const) {
      const response = await mcp(new Request("https://askone.example/api/mcp", { method: "POST", headers: {
        Authorization: `Bearer ${token.plaintext}`, "Content-Type": "application/json", Accept: "application/json, text/event-stream",
      }, body }));
      expect(response.status).toBe(status); expect((await response.json()).error.code).toBe(code);
    }
    expect(mock.rpc).not.toHaveBeenCalled();
  });
});
