import { beforeEach, describe, expect, it, vi } from "vitest";

// Both real GET handlers, real authz and aggregate adapter, mocked storage and
// verified session. This covers forged room codes on reads, not only writes.
const mocks = vi.hoisted(() => ({ resolve: vi.fn(), caller: vi.fn(), from: vi.fn(), rpc: vi.fn(), limit: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/rooms", () => ({ resolveRoom: mocks.resolve }));
vi.mock("@/lib/session", () => ({ currentCaller: mocks.caller }));
vi.mock("@/lib/db", () => ({ db: () => ({ from: mocks.from, rpc: mocks.rpc }) }));
vi.mock("@/lib/rate-limit", () => ({ rateLimit: mocks.limit }));
import { GET as questions } from "@/app/rooms/[code]/export/route";
import { GET as surveys } from "@/app/rooms/[code]/export/surveys/route";
import { CSV_HEADER, SURVEYS_CSV_HEADER } from "@/lib/export";
const workspace = { id: "workspace-a", kind: "organization", clerk_org_id: "org-a" };
const caller = { userId: "user-a", orgId: "org-a", orgRole: "org:admin" };
const room = { id: "room-a", code: "ABC123", name: "Product office hours" };
const surveyId = "00000000-0000-4000-8000-000000000001";
function query(rows: unknown[]) {
  return { select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), in: vi.fn().mockReturnThis(), order: vi.fn().mockReturnThis(), limit: vi.fn().mockResolvedValue({ data: rows, error: null }) };
}
function get(handler: typeof questions, code = "ABC123") { return handler(new Request(`https://askone.example/rooms/${code}/export`), { params: Promise.resolve({ code }) }); }
beforeEach(() => { vi.clearAllMocks(); mocks.resolve.mockResolvedValue({ room, workspace }); mocks.caller.mockResolvedValue(caller); mocks.limit.mockResolvedValue(null); mocks.from.mockReturnValue(query([])); });

describe.each([["questions", questions], ["surveys", surveys]] as const)("%s CSV isolation", (kind, handler) => {
  it("returns identical 404 bodies for another workspace's code and an unknown code, spending no quota", async () => {
    mocks.caller.mockResolvedValue({ ...caller, orgId: "org-b" });
    const foreign = await get(handler);
    mocks.resolve.mockResolvedValue(null);
    const missing = await get(handler, "ZZZZZZ");
    expect(foreign.status).toBe(404); expect(missing.status).toBe(404);
    expect(await foreign.text()).toBe(await missing.text());
    expect(mocks.limit).not.toHaveBeenCalled(); expect(mocks.from).not.toHaveBeenCalled(); expect(mocks.rpc).not.toHaveBeenCalled();
  });
  it.each([null, { ...caller, orgRole: "org:moderator" }])("refuses a caller without room:manage %j", async value => {
    mocks.caller.mockResolvedValue(value); expect((await get(handler)).status).toBe(404);
    expect(mocks.limit).not.toHaveBeenCalled(); expect(mocks.from).not.toHaveBeenCalled();
  });
  it("uses the same authorized export budget and returns its HTTP retry delay", async () => {
    mocks.limit.mockResolvedValue({ error: "Wait", retryAfter: 8 });
    const response = await get(handler);
    expect(response.status).toBe(429); expect(response.headers.get("Retry-After")).toBe("8");
    expect(mocks.limit).toHaveBeenCalledWith(workspace.id, caller.userId, "export", 10);
    expect(mocks.from).not.toHaveBeenCalled();
  });
  it("scopes metadata to the authorized room, including forged request query parameters", async () => {
    const storage = query([]); mocks.from.mockReturnValue(storage);
    const response = await handler(new Request("https://askone.example/rooms/ABC123/export?roomId=foreign&workspaceId=other"), { params: Promise.resolve({ code: "ABC123" }) });
    expect(response.status).toBe(200); await response.text();
    expect(storage.eq).toHaveBeenCalledWith("room_id", room.id);
    expect(response.headers.get("Cache-Control")).toBe("private, no-store");
    const filename = `askone-ABC123-product-office-hours${kind === "surveys" ? "-surveys" : ""}.csv`;
    expect(response.headers.get("Content-Disposition")).toBe(`attachment; filename="${filename}"; filename*=UTF-8''${filename}`);
  });
  it.each([
    ["Café d’été", "-cafe-d-ete"],
    ["中文🚀", ""],
  ])("names the file from the currently resolved room %j and leaves row one as columns", async (name, slug) => {
    mocks.resolve.mockResolvedValue({ room: { ...room, name }, workspace });
    const response = await get(handler);
    const filename = `askone-ABC123${slug}${kind === "surveys" ? "-surveys" : ""}.csv`;
    expect(response.headers.get("Content-Disposition")).toBe(`attachment; filename="${filename}"; filename*=UTF-8''${filename}`);
    expect(await response.text()).toBe(kind === "surveys" ? SURVEYS_CSV_HEADER : CSV_HEADER);
  });
});

it("surveys CSV binds every aggregate to the resolved room and exports private results with escaping", async () => {
  mocks.from.mockReturnValue(query([{ id: surveyId, position: 1, question: '=Question, "quoted"', mode: "single", status: "live", results_public: false, kind: "choice", correct_option_id: null }]));
  mocks.rpc.mockResolvedValue({ data: { kind: "choice", respondents: 1, options: [
    { id: "00000000-0000-4000-8000-000000000002", label: "@formula", position: 1, count: 1 },
    { id: "00000000-0000-4000-8000-000000000003", label: "Normal", position: 2, count: 0 },
  ] }, error: null });
  const response = await get(surveys), csv = await response.text();
  expect(mocks.rpc).toHaveBeenCalledExactlyOnceWith("survey_results", { p_survey_id: surveyId, p_room_id: room.id });
  expect(csv).toContain('"\'=Question, ""quoted"""');
  expect(csv).toContain('"\'@formula","1","1"');
  expect(csv).toContain('"Normal","0","1"');
  expect(csv).not.toContain(surveyId); expect(csv).not.toContain("room-a");
});
