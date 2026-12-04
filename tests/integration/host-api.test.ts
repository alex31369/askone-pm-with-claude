import { createHash, randomUUID } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SERVER, REASON_TO_SKIP, makeWorkspace, makeRoom, makeParticipant, dropWorkspaces } from "./support/project";
import { accepted, answer, makeSurvey, manage } from "./support/surveys";
// Real route handlers, crypto, queries, constraints and durable throttling.
// Only member identity/configuration are synthetic; no Clerk/provider traffic.
vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ db: () => SERVER }));
vi.mock("@/lib/env", () => ({ env: () => ({ API_TOKEN_PEPPER: "integration-only-pepper-".repeat(3), APP_URL: "https://askone.example",
  NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY: "pk_test_Y2xlcmsuZXhhbXBsZS5jb20k" }) }));
import { mintApiToken, revokeApiToken } from "@/lib/api-tokens";
import { newApiToken } from "@/lib/api-token-crypto";
import { GET as rooms } from "@/app/api/v1/rooms/route";
import { GET as qa } from "@/app/api/v1/rooms/[code]/route";
import { GET as surveys } from "@/app/api/v1/rooms/[code]/surveys/route";
import { POST as mcp } from "@/app/api/mcp/route";
import { POST as openRoom } from "@/app/api/v1/rooms/[code]/open/route";
import { POST as closeSurvey } from "@/app/api/v1/rooms/[code]/surveys/[surveyId]/close/route";
import { POST as moderateQuestion } from "@/app/api/v1/rooms/[code]/questions/[questionId]/moderate/route";
import { POST as answerQuestion } from "@/app/api/v1/rooms/[code]/questions/[questionId]/answer/route";

const workspaces: string[] = [];
afterEach(async () => { await dropWorkspaces(workspaces.splice(0)); });
async function fixture() {
  const ws = await makeWorkspace(); workspaces.push(ws.id);
  const workspace = { id: ws.id, kind: "organization", clerk_org_id: ws.clerkOrgId };
  const caller = { userId: `user_${randomUUID()}`, orgId: ws.clerkOrgId, orgRole: "org:admin" };
  const id = randomUUID();
  const token = await mintApiToken(workspace, caller, { id, name: "Integration FAQ" });
  return { workspace, caller, token, id, room: await makeRoom(ws.id) };
}
function request(token: string, query = "") {
  return new Request(`https://askone.example/api/v1/rooms${query}`, { headers: { Authorization: `Bearer ${token}` } });
}
const context = (code: string) => ({ params: Promise.resolve({ code }) });
function rpcRequest(token: string, method: string, params?: unknown) {
  return new Request("https://askone.example/api/mcp", { method: "POST", headers: {
    Authorization: `Bearer ${token}`, "Content-Type": "application/json", Accept: "application/json, text/event-stream",
  }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
}
describe.skipIf(!!REASON_TO_SKIP)("host API against development Postgres", () => {
  it("keeps legacy read access and denies all four stage-2 REST/MCP actions", async () => {
    const a = await fixture();
    const legacy = newApiToken(a.workspace.id, "integration-only-pepper-".repeat(3));
    accepted(await SERVER.from("api_tokens").insert({ workspace_id: a.workspace.id, name: "Legacy", kid: legacy.kid,
      hash: legacy.hash, scopes: ["rooms:read"] }), "legacy token");
    for (const route of [rooms, qa, surveys]) expect((await route(request(legacy.plaintext), context(a.room.code))).status).toBe(200);
    const params = { params: Promise.resolve({ code: a.room.code, surveyId: randomUUID(), questionId: randomUUID() }) };
    for (const route of [openRoom, closeSurvey, moderateQuestion, answerQuestion]) {
      const response = await route(new Request("https://askone.example/api/v1/rooms", { method: "POST",
        headers: { Authorization: `Bearer ${legacy.plaintext}`, "Content-Type": "application/json" }, body: "{}" }), params);
      expect(response.status).toBe(403); expect((await response.json()).error.code).toBe("insufficient_scope");
    }
    for (const [name, args] of [["open_room", {}], ["close_survey", { survey_id: randomUUID() }],
      ["moderate_question", { question_id: randomUUID(), action: "approve" }], ["answer_question", { question_id: randomUUID() }]] as const) {
      const result = await (await mcp(rpcRequest(legacy.plaintext, "tools/call", { name, arguments: { code: a.room.code, ...args } }))).json();
      expect(result.result.isError).toBe(true); expect(JSON.parse(result.result.content[0].text).error.code).toBe("insufficient_scope");
    }
  });
  it("mints, uses, revokes idempotently, refuses; mint replay cannot reveal or create a second token", async () => {
    const a = await fixture();
    expect((await rooms(request(a.token))).status).toBe(200);
    await expect(mintApiToken(a.workspace, a.caller, { id: a.id, name: "Integration FAQ" })).rejects.toMatchObject({ status: 409 });
    const before = await SERVER.from("api_tokens").select("*").eq("id", a.id).single();
    expect(before.error).toBeNull(); expect(before.data?.last_used_at).not.toBeNull();
    expect(JSON.stringify(before.data)).not.toContain(a.token);
    await revokeApiToken(a.workspace, a.caller, a.id);
    const first = await SERVER.from("api_tokens").select("revoked_at").eq("id", a.id).single();
    await revokeApiToken(a.workspace, a.caller, a.id);
    const second = await SERVER.from("api_tokens").select("revoked_at").eq("id", a.id).single();
    expect(second.data).toEqual(first.data);
    expect((await rooms(request(a.token))).status).toBe(401);
    expect((await qa(request(a.token), context(a.room.code))).status).toBe(401);
    expect((await surveys(request(a.token), context(a.room.code))).status).toBe(401);
    expect((await mcp(rpcRequest(a.token, "tools/list"))).status).toBe(401);
    const resurrection = await SERVER.from("api_tokens").update({ revoked_at: null }).eq("id", a.id);
    expect(resurrection.error?.code).toBe("23514");
  });
  it("returns identical foreign/missing refusals for both room reads and MCP, and isolates room lists", async () => {
    const a = await fixture(), b = await fixture();
    for (const route of [qa, surveys]) {
      const foreign = await route(request(a.token), context(b.room.code));
      const missing = await route(request(a.token), context("ZZZZZZ"));
      expect(foreign.status).toBe(404); expect(missing.status).toBe(404);
      expect(await foreign.json()).toEqual(await missing.json());
    }
    const list = await (await rooms(request(a.token))).json();
    expect(list.rooms.map((room: { code: string }) => room.code)).toEqual([a.room.code]);
    for (const name of ["get_room_qa", "get_survey_results"]) {
      const foreign = await (await mcp(rpcRequest(a.token, "tools/call", { name, arguments: { code: b.room.code } }))).json();
      const missing = await (await mcp(rpcRequest(a.token, "tools/call", { name, arguments: { code: "ZZZZZZ" } }))).json();
      expect(foreign).toEqual(missing); expect(foreign.result.isError).toBe(true);
    }
    await expect(revokeApiToken(a.workspace, a.caller, b.id)).rejects.toMatchObject({ status: 404 });
    expect((await rooms(request(b.token))).status).toBe(200);
  });
  it("rejects wrong secrets and tokens lacking rooms:read, even when their kid exists", async () => {
    const a = await fixture();
    expect((await rooms(request(a.token.slice(0, a.token.indexOf(".") + 1) + "x".repeat(43)))).status).toBe(401);
    const other = newApiToken(a.workspace.id, "integration-only-pepper-".repeat(3));
    const result = await SERVER.from("api_tokens").insert({ workspace_id: a.workspace.id, kid: other.kid, hash: other.hash, name: "Future scope", scopes: ["other:scope"] });
    expect(result.error).toBeNull();
    expect((await rooms(request(other.plaintext))).status).toBe(403);
    const duplicate = await SERVER.from("api_tokens").insert({ workspace_id: a.workspace.id, kid: other.kid, hash: other.hash, name: "Duplicate", scopes: ["rooms:read"] });
    expect(duplicate.error?.code).toBe("23505");
  });
  it("uses the database rate bucket and returns Retry-After without throttling a sibling token", async () => {
    const a = await fixture();
    const filled = await SERVER.from("action_limits").insert({ workspace_id: a.workspace.id,
      actor_hash: createHash("sha256").update(a.id).digest("hex"), surface: "host-api", hits: 60 });
    expect(filled.error).toBeNull();
    const response = await rooms(request(a.token));
    expect(response.status).toBe(429); expect(Number(response.headers.get("Retry-After"))).toBeGreaterThan(0);
    const other = await mintApiToken(a.workspace, a.caller, { id: randomUUID(), name: "Sibling" });
    expect((await rooms(request(other))).status).toBe(200);
  });
  it("reads private survey aggregates but withholds quiz keys until closure and cloud identities always", async () => {
    const a = await fixture();
    const participant = await makeParticipant(a.room.id);
    const quiz = await makeSurvey(a.room.id, { p_correct_position: 1 });
    const rating = await makeSurvey(a.room.id, { p_kind: "rating", p_options: ["1", "2", "3", "4", "5"], p_scores: [1, 2, 3, 4, 5] });
    const cloud = await makeSurvey(a.room.id, { p_kind: "word_cloud", p_mode: null, p_options: [] });
    for (const survey of [quiz, rating, cloud]) accepted(await manage("launch_survey", survey), "launch fixture");
    accepted(await answer(quiz.id, participant, [quiz.options[0].id]), "quiz answer");
    accepted(await answer(rating.id, participant, [rating.options[3].id]), "rating answer");
    accepted(await SERVER.rpc("answer_word_cloud", { p_survey_id: cloud.id, p_participant_id: participant, p_text: "Useful" }), "cloud answer");
    const live = await (await surveys(request(a.token), context(a.room.code))).json();
    expect(live.surveys[0]).not.toHaveProperty("correct_option_id");
    expect(live.surveys[0].options[0].count).toBe(1);
    expect(live.surveys[1].average).toBe(4);
    expect(live.surveys[2].words).toEqual([{ word: "Useful", count: 1 }]);
    expect(JSON.stringify(live)).not.toMatch(/participantId|participant_id|submissions/);
    expect(JSON.stringify(live)).not.toContain(participant);
    accepted(await manage("close_survey", quiz), "close quiz");
    const closed = await (await surveys(request(a.token), context(a.room.code))).json();
    expect(closed.surveys[0].correct_option_id).toBe(quiz.options[0].id);
    expect(closed.surveys[0].results_public).toBe(false);
    accepted(await SERVER.rpc("hide_survey_text", { p_room_id: a.room.id, p_survey_id: cloud.id, p_participant_id: participant }), "hide cloud response");
    const hidden = await (await surveys(request(a.token), context(a.room.code))).json();
    expect(hidden.surveys[2].words).toEqual([]);
    expect(JSON.stringify(hidden)).not.toContain("Useful");
    const tool = await (await mcp(rpcRequest(a.token, "tools/call", { name: "get_survey_results", arguments: { code: a.room.code } }))).json();
    expect(tool.result.structuredContent.surveys).toEqual(hidden.surveys);
  });
  it("pages rooms and Q&A without hidden rows or identities, including global FAQ ordering", async () => {
    const a = await fixture(); await makeRoom(a.workspace.id);
    const first = await (await rooms(request(a.token, "?limit=1"))).json();
    const next = await (await rooms(request(a.token, `?limit=1&cursor=${first.next_cursor}`))).json();
    expect(first.rooms[0].code).not.toBe(next.rooms[0].code); expect(next.next_cursor).toBeNull();
    const participant = await makeParticipant(a.room.id);
    const inserted = await SERVER.from("questions").insert([
      { room_id: a.room.id, participant_id: participant, body: "<b>Question</b>", status: "approved", vote_count: 8 },
      { room_id: a.room.id, participant_id: participant, body: "Pending", status: "pending", vote_count: 99 },
      { room_id: a.room.id, participant_id: participant, body: "Answered", status: "answered", vote_count: 0, answer_body: "<script>plain text</script>", answered_at: new Date().toISOString() },
      { room_id: a.room.id, participant_id: participant, body: "Hidden canary", status: "hidden", vote_count: 0 },
    ]);
    expect(inserted.error).toBeNull();
    const whole = await (await qa(request(a.token), context(a.room.code))).json();
    expect(whole.questions).toHaveLength(3);
    expect(JSON.stringify(whole)).not.toMatch(/Hidden canary|participant_id|token_hash/);
    expect(JSON.stringify(whole)).not.toContain(participant);
    let cursor: string | null = null;
    const names: string[] = [];
    do {
      const response = await mcp(rpcRequest(a.token, "tools/call", { name: "get_room_qa", arguments: { code: a.room.code, limit: 1, ...(cursor ? { cursor } : {}) } }));
      const data = await response.json();
      expect(data.result.isError).toBe(false);
      expect(data.result.structuredContent.questions).toHaveLength(1);
      expect(data.result.structuredContent.questions[0].id).toMatch(/^[0-9a-f-]{36}$/);
      expect(JSON.stringify(data.result.structuredContent)).not.toMatch(/Hidden canary|participant_id|token_hash/);
      names.push(data.result.content[0].text);
      cursor = data.result.structuredContent.next_cursor;
    } while (cursor);
    expect(names).toHaveLength(3);
    expect(names[0]).toContain("## Answered"); expect(names[0]).toContain("&lt;script&gt;");
    expect(names[1]).toContain("## &lt;b&gt;Question&lt;/b&gt;"); expect(names[2]).toContain("Pending moderation");
    const tools = await (await mcp(rpcRequest(a.token, "tools/list"))).json();
    expect(tools.result.tools).toHaveLength(10);
  });
});
