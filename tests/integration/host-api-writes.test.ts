import { randomUUID } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SERVER, REASON_TO_SKIP, makeWorkspace, dropWorkspaces } from "./support/project";
import { makeSurvey, accepted } from "./support/surveys";
// Handlers, auth, SQL, limits and serialization are real on development.
// Only Clerk billing is a fake SDK resource: no checkout/provider traffic.
const billing = vi.hoisted(() => ({ get: vi.fn(), paid: new Set<string>() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ db: () => SERVER }));
vi.mock("@/lib/env", () => ({ env: () => ({ API_TOKEN_PEPPER: "l8-integration-pepper-".repeat(3), APP_URL: "https://askone.example" }) }));
vi.mock("@clerk/nextjs/server", async () => {
  const { recordedBilling } = await import("./support/clerk-billing");
  return { clerkClient: async () => ({ billing: recordedBilling(billing.paid, billing.get) }) };
});
import { mintApiToken } from "@/lib/api-tokens";
import { newApiToken } from "@/lib/api-token-crypto";
import { GET as rooms, POST as createRoom } from "@/app/api/v1/rooms/route";
import { GET as qa } from "@/app/api/v1/rooms/[code]/route";
import { GET as results, POST as createSurvey } from "@/app/api/v1/rooms/[code]/surveys/route";
import { POST as closeRoom } from "@/app/api/v1/rooms/[code]/close/route";
import { POST as mcp } from "@/app/api/mcp/route";

// These tests drive REST and MCP handlers through long sequences of real
// development-database round trips, so their budget follows that database's
// latency, not the code. Measured 2026-11-04 (L22) at a 329-514 ms median read:
// four of them ran past the default 30 s on this release, every reached
// assertion passing. Three did the same on production's code (1d1c843); run
// side by side, the fourth took 21.6 s on the release and 21.4 s on
// production. A real hang still fails at 120 s.
vi.setConfig({ testTimeout: 120_000 });

const workspaces: string[] = [];
afterEach(async () => { await dropWorkspaces(workspaces.splice(0)); billing.paid.clear(); });
async function fixture(paid = false) {
  const ws = await makeWorkspace(); workspaces.push(ws.id);
  if (paid) billing.paid.add(ws.clerkOrgId);
  const workspace = { id: ws.id, kind: "organization", clerk_org_id: ws.clerkOrgId };
  const id = randomUUID();
  const token = await mintApiToken(workspace, { userId: `user_${randomUUID()}`, orgId: ws.clerkOrgId, orgRole: "org:admin" }, { id, name: "L8 integration" });
  return { ...ws, token, tokenId: id };
}
function request(token: string, input?: unknown) {
  return new Request("https://askone.example/api/v1/rooms", { method: input === undefined ? "GET" : "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    ...(input === undefined ? {} : { body: JSON.stringify(input) }) });
}
const context = (code: string) => ({ params: Promise.resolve({ code }) });
async function opened(token: string, input: Record<string, unknown> = {}) {
  const response = await createRoom(request(token, { name: "L8 room", ...input }));
  expect(response.status).toBe(200); return response.json();
}
async function rpc(token: string, name: string, args: unknown = {}) {
  return (await mcp(new Request("https://askone.example/api/mcp", { method: "POST", headers: {
    Authorization: `Bearer ${token}`, "Content-Type": "application/json", Accept: "application/json, text/event-stream",
  }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }) }))).json();
}
const poll = { type: "poll", question: "What next?", options: ["Practice", "Discussion"] };
describe.skipIf(!!REASON_TO_SKIP)("L8 token writes against development Postgres", () => {
  it("keeps legacy read-only credentials readable and refuses every REST/MCP write; new scopes are immutable", async () => {
    const a = await fixture(); const room = await opened(a.token);
    const legacy = newApiToken(a.id, "l8-integration-pepper-".repeat(3));
    accepted(await SERVER.from("api_tokens").insert({ workspace_id: a.id, name: "Legacy", kid: legacy.kid, hash: legacy.hash, scopes: ["rooms:read"] }), "legacy token");
    const stored = await SERVER.from("api_tokens").select("scopes").eq("id", a.tokenId).single();
    expect(stored.data?.scopes).toEqual(["rooms:read", "rooms:write"]);
    for (const route of [rooms, qa, results]) expect((await route(request(legacy.plaintext), context(room.room.code))).status).toBe(200);
    for (const [route, input] of [[createRoom, { name: "Forbidden" }], [createSurvey, poll], [closeRoom, {}]] as const) {
      const response = await route(request(legacy.plaintext, input), context(room.room.code));
      expect(response.status).toBe(403); expect((await response.json()).error.code).toBe("insufficient_scope");
    }
    for (const [name, args] of [["create_room", { name: "Forbidden" }], ["create_survey", { code: room.room.code, ...poll }], ["close_room", { code: room.room.code }]] as const) {
      const result = await rpc(legacy.plaintext, name, args);
      expect(result.result.isError).toBe(true); expect(JSON.parse(result.result.content[0].text).error.code).toBe("insufficient_scope");
    }
    const widened = await SERVER.from("api_tokens").update({ scopes: ["rooms:read", "rooms:write"] }).eq("kid", legacy.kid);
    expect(widened.error?.code).toBe("23514");
  });
  it("isolates all three REST/MCP writes, with identical foreign/missing room refusals", async () => {
    const a = await fixture(), b = await fixture();
    const sameRequest = randomUUID();
    const mine = await opened(a.token, { request_id: sameRequest }), other = await opened(b.token, { request_id: sameRequest });
    expect(mine.room.code).not.toBe(other.room.code);
    expect((await createRoom(request(a.token, { name: "Wrong owner", workspace_id: b.id }))).status).toBe(400);
    for (const route of [createSurvey, closeRoom]) {
      const input = route === createSurvey ? poll : {};
      const foreign = await route(request(a.token, input), context(other.room.code));
      const missing = await route(request(a.token, input), context("ZZZZZZ"));
      expect(foreign.status).toBe(404); expect(missing.status).toBe(404);
      expect(await foreign.json()).toEqual(await missing.json());
    }
    for (const name of ["create_survey", "close_room"]) {
      const args = name === "create_survey" ? poll : {};
      expect(await rpc(a.token, name, { code: other.room.code, ...args })).toEqual(await rpc(a.token, name, { code: "ZZZZZZ", ...args }));
    }
    expect((await (await rooms(request(a.token))).json()).rooms.map((room: { code: string }) => room.code)).toEqual([mine.room.code]);
    const bState = await SERVER.from("rooms").select("status").eq("workspace_id", b.id).single();
    expect(bState.data?.status).toBe("open");
  });
  it("stamps Clerk plan/branding, keeps plain text, and compares immutable creation intent on retries", async () => {
    const a = await fixture(true); const request_id = randomUUID();
    const input = { name: "<b>Workshop</b>", description: "<script>host notes</script>", request_id };
    const first = await opened(a.token, input);
    expect(first).toMatchObject({ join_url: `https://askone.example/r/${first.room.code}`, host_url: `https://askone.example/rooms/${first.room.code}` });
    const row = await SERVER.from("rooms").select("*").eq("code", first.room.code).single();
    expect(row.data).toMatchObject({ workspace_id: a.id, participant_cap: 1000, branding_enabled: true, ai_question_allowance: 10000, moderation: "ai", description: input.description });
    expect(billing.get).toHaveBeenCalledWith(a.clerkOrgId);
    accepted(await SERVER.from("rooms").update({ name: "Renamed", description: "Edited" }).eq("code", first.room.code), "edited room");
    expect((await opened(a.token, input)).room).toMatchObject({ code: first.room.code, name: "Renamed", description: "Edited" });
    for (const change of [{ name: "Different" }, { description: "Different" }, { open: false }, { moderation: "human" }]) {
      const response = await createRoom(request(a.token, { ...input, ...change }));
      expect(response.status).toBe(409); expect((await response.json()).error.code).toBe("request_conflict");
    }
    const changed = await SERVER.from("rooms").update({ api_creation_payload: {} }).eq("code", first.room.code);
    expect(changed.error?.code).toBe("23514");
    const prepared = await opened(a.token, { name: "Upcoming", open: false, moderation: "human" });
    expect(prepared.room.status).toBe("prepared");
    const prepRow = await SERVER.from("rooms").select("moderation,opened_at").eq("code", prepared.room.code).single();
    expect(prepRow.data).toEqual({ moderation: "manual", opened_at: null });
    expect(JSON.stringify(first)).not.toMatch(/workspace_id|api_creation_payload|clerk_org_id/);
  });
  it("enforces the Free open-room limit under concurrent creation and permits replay at the limit", async () => {
    const a = await fixture(); const inputs = [0, 1].map(i => ({ name: `Race ${i}`, request_id: randomUUID() }));
    const responses = await Promise.all(inputs.map(input => createRoom(request(a.token, input))));
    expect(responses.map(response => response.status).sort()).toEqual([200, 409]);
    const winner = responses.findIndex(response => response.status === 200);
    const first = await responses[winner].json();
    expect((await opened(a.token, inputs[winner])).room.code).toBe(first.room.code);
    const refusal = await responses[1 - winner].json(); expect(refusal.error.code).toBe("room_limit_reached");
    const row = await SERVER.from("rooms").select("participant_cap,ai_question_allowance,branding_enabled").eq("workspace_id", a.id).single();
    expect(row.data).toEqual({ participant_cap: 100, ai_question_allowance: 1000, branding_enabled: false });
  });
  it("creates every survey kind, supports drafts, rolls back refused launches and replays after closure", async () => {
    const a = await fixture(); const room = await opened(a.token);
    for (const input of [poll, { ...poll, allow_multiple: true }, { ...poll, type: "quiz", correct_option: 1 },
      { type: "rating", question: "Rate it", scale: 10, low_label: "Low", high_label: "High" }, { type: "word_cloud", question: "One word" }]) {
      const request_id = randomUUID();
      const response = await createSurvey(request(a.token, { ...input, request_id }), context(room.room.code));
      expect(response.status).toBe(200); const result = await response.json();
      expect(result.survey.status).toBe("live"); expect(result.survey).not.toHaveProperty("correct_option_id");
      const replay = await (await createSurvey(request(a.token, { ...input, request_id }), context(room.room.code))).json();
      expect(replay.survey.id).toBe(result.survey.id);
    }
    const prepared = await opened(a.token, { name: "Prepared", open: false });
    const refused = await createSurvey(request(a.token, poll), context(prepared.room.code));
    expect(refused.status).toBe(409); expect((await refused.json()).error.code).toBe("room_not_open");
    const drafts = await (await results(request(a.token), context(prepared.room.code))).json(); expect(drafts.surveys).toEqual([]);
    const request_id = randomUUID();
    const draft = await (await createSurvey(request(a.token, { ...poll, launch: false, request_id }), context(prepared.room.code))).json();
    expect(draft.survey.status).toBe("draft");
    expect(draft.survey.respondents).toBeNull();
    const closed = await closeRoom(request(a.token, {}), context(room.room.code)); expect(closed.status).toBe(200);
    const all = await (await results(request(a.token), context(room.room.code))).json();
    expect(all.surveys).toHaveLength(5); expect(all.surveys.every((survey: { status: string }) => survey.status === "closed")).toBe(true);
    expect(all.surveys[2].correct_option_id).toBeTruthy();
    const again = await closeRoom(request(a.token, {}), context(room.room.code)); expect(await again.json()).toEqual(await closed.json());
    const receipts = await SERVER.from("close_emails").select("id").eq("room_id", (await SERVER.from("rooms").select("id").eq("code", room.room.code).single()).data!.id);
    expect(receipts.data).toEqual([]);
    const batch = await SERVER.from("surveys").select("closed_at").eq("room_id", (await SERVER.from("rooms").select("id").eq("code", room.room.code).single()).data!.id);
    expect(new Set(batch.data!.map(survey => survey.closed_at)).size).toBe(1);
  });
  it("enforces the 50-survey cap transactionally across concurrent writes", async () => {
    const a = await fixture(); const created = await opened(a.token);
    const room = await SERVER.from("rooms").select("id").eq("code", created.room.code).single();
    for (let index = 0; index < 49; index++) await makeSurvey(room.data!.id);
    const responses = await Promise.all([0, 1].map(() => createSurvey(request(a.token, poll), context(created.room.code))));
    expect(responses.map(response => response.status).sort()).toEqual([200, 409]);
    expect((await responses.find(response => response.status === 409)!.json()).error.code).toBe("survey_limit_reached");
    const count = await SERVER.from("surveys").select("id", { count: "exact", head: true }).eq("room_id", room.data!.id);
    expect(count.count).toBe(50);
  });
  it("calls all three MCP tools through the same implementation and retry identity as REST", async () => {
    const a = await fixture(); const request_id = randomUUID();
    const created = await rpc(a.token, "create_room", { name: "MCP room", request_id });
    expect(created.result.isError).toBe(false); const room = created.result.structuredContent.room;
    expect((await opened(a.token, { name: "MCP room", request_id })).room.code).toBe(room.code);
    const surveyId = randomUUID();
    const survey = await rpc(a.token, "create_survey", { code: room.code, ...poll, request_id: surveyId });
    expect(survey.result.isError).toBe(false);
    const replay = await (await createSurvey(request(a.token, { ...poll, request_id: surveyId }), context(room.code))).json();
    expect(replay.survey.id).toBe(survey.result.structuredContent.survey.id);
    const closed = await rpc(a.token, "close_room", { code: room.code });
    expect(closed.result.structuredContent.room.status).toBe("closed");
    const surviving = await rpc(a.token, "create_survey", { code: room.code, ...poll, request_id: surveyId });
    expect(surviving.result.isError).toBe(false); expect(surviving.result.structuredContent.survey.status).toBe("closed");
    expect(await rpc(a.token, "close_room", { code: room.code })).toEqual(closed);
  });
});
