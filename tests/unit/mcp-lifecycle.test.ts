import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
// Real MCP negotiation, JSON-RPC and argument validation; fake authenticated
// principal and shared host handlers. Real SQL semantics live in integration.
const mock = vi.hoisted(() => ({ open: vi.fn(), close: vi.fn(), moderate: vi.fn(), answer: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/env", () => ({ env: () => ({ APP_URL: "https://askone.example" }) }));
vi.mock("@/lib/mcp-auth", () => ({ requireMcpPrincipal: async () => ({ workspaceId: "owned", tokenId: "token", scopes: ["rooms:read", "rooms:write"] }) }));
vi.mock("@/lib/host-api", () => ({ apiRooms: vi.fn(), apiRoomQa: vi.fn(), apiSurveyResults: vi.fn(),
  apiCreateRoom: vi.fn(), apiCreateSurvey: vi.fn(), apiCloseRoom: vi.fn(),
  apiOpenRoom: mock.open, apiCloseSurvey: mock.close, apiModerateQuestion: mock.moderate, apiAnswerQuestion: mock.answer }));
import { mcpPost } from "@/lib/mcp-server";
function request(name: string, args: unknown) {
  return new Request("https://askone.example/api/mcp", { method: "POST", headers: {
    "Content-Type": "application/json", Accept: "application/json, text/event-stream",
  }, body: JSON.stringify({ jsonrpc: "2.0", id: 7, method: "tools/call", params: { name, arguments: args } }) });
}
beforeEach(() => { vi.resetAllMocks(); });
describe("MCP lifecycle calls before database migration", () => {
  it("dispatches all four tools to shared handlers and preserves their structured receipts", async () => {
    const question = randomUUID(), survey = randomUUID();
    const cases = [
      { name: "open_room", handler: mock.open, args: { code: "ABC123" }, expected: ["ABC123", {}] },
      { name: "close_survey", handler: mock.close, args: { code: "ABC123", survey_id: survey, show_results: false }, expected: ["ABC123", survey, { show_results: false }] },
      { name: "moderate_question", handler: mock.moderate, args: { code: "ABC123", question_id: question, action: "hide" }, expected: ["ABC123", question, { action: "hide" }] },
      { name: "answer_question", handler: mock.answer, args: { code: "ABC123", question_id: question, answer: "  Literal <b>answer</b>  " }, expected: ["ABC123", question, { answer: "Literal <b>answer</b>" }] },
    ];
    for (const { name, handler, args, expected } of cases) {
      const receipt = { room: { code: "ABC123" }, join_url: "https://askone.example/r/ABC123", action: name };
      handler.mockResolvedValue(receipt);
      const response = await mcpPost(request(name, args)); expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ jsonrpc: "2.0", id: 7, result: {
        content: [{ type: "text", text: JSON.stringify(receipt) }], structuredContent: receipt, isError: false,
      } });
      expect(handler).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ workspaceId: "owned", scopes: ["rooms:read", "rooms:write"] }), ...expected);
    }
  });
  it("rejects invalid lifecycle arguments as JSON-RPC errors before invoking handlers", async () => {
    for (const [name, args] of [
      ["open_room", { code: "ABC123", participant_cap: 5000 }],
      ["close_survey", { code: "ABC123", survey_id: "invalid" }],
      ["moderate_question", { code: "ABC123", question_id: randomUUID(), action: "ban" }],
      ["answer_question", { code: "ABC123", question_id: randomUUID(), answer: "x".repeat(1001) }],
    ] as const) {
      const result = await (await mcpPost(request(name, args))).json();
      expect(result).toEqual({ jsonrpc: "2.0", id: 7, error: { code: -32602, message: "Invalid tool arguments" } });
    }
    for (const handler of Object.values(mock)) expect(handler).not.toHaveBeenCalled();
  });
});
