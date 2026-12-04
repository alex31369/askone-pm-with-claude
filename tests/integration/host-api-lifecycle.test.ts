import { randomUUID } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SERVER, REASON_TO_SKIP, makeWorkspace, makeRoom, dropWorkspaces } from "./support/project";
import { accepted, makeSurvey, manage } from "./support/surveys";
// Requires 20261006080002_l8_host_api_lifecycle on development. Real handlers,
// bearer auth, SQL, limits, state rules and disclosure; fake Clerk billing only.
const billing = vi.hoisted(() => ({ paid: new Set<string>() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ db: () => SERVER }));
vi.mock("@/lib/env", () => ({ env: () => ({ API_TOKEN_PEPPER: "l8-stage2-pepper-".repeat(3), APP_URL: "https://askone.example" }) }));
vi.mock("@clerk/nextjs/server", async () => {
  const { recordedBilling } = await import("./support/clerk-billing");
  return { clerkClient: async () => ({ billing: recordedBilling(billing.paid) }) };
});
import { mintApiToken } from "@/lib/api-tokens";
import { GET as qa } from "@/app/api/v1/rooms/[code]/route";
import { POST as openRoom } from "@/app/api/v1/rooms/[code]/open/route";
import { POST as closeSurvey } from "@/app/api/v1/rooms/[code]/surveys/[surveyId]/close/route";
import { POST as moderateQuestion } from "@/app/api/v1/rooms/[code]/questions/[questionId]/moderate/route";
import { POST as answerQuestion } from "@/app/api/v1/rooms/[code]/questions/[questionId]/answer/route";
import { POST as mcp } from "@/app/api/mcp/route";
import { newRoomCode } from "@/lib/room-code";
import type { Tables } from "@/lib/database.types";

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
async function fixture() {
  const ws = await makeWorkspace(); workspaces.push(ws.id);
  const token = await mintApiToken({ id: ws.id, kind: "organization", clerk_org_id: ws.clerkOrgId },
    { userId: `user_${randomUUID()}`, orgId: ws.clerkOrgId, orgRole: "org:admin" }, { id: randomUUID(), name: "L8 lifecycle" });
  return { ...ws, token, room: await makeRoom(ws.id, { moderation: "ai", aiAllowance: 777 }) };
}
function request(token: string, input?: unknown) {
  return new Request("https://askone.example/api/v1/rooms", { method: input === undefined ? "GET" : "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, ...(input === undefined ? {} : { body: JSON.stringify(input) }) });
}
const context = (code: string, id: string = randomUUID()) => ({ params: Promise.resolve({ code, surveyId: id, questionId: id }) });
async function rpc(token: string, name: string, args: unknown) {
  return (await mcp(new Request("https://askone.example/api/mcp", { method: "POST", headers: {
    Authorization: `Bearer ${token}`, "Content-Type": "application/json", Accept: "application/json, text/event-stream",
  }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }) }))).json();
}
async function question(roomId: string, status = "pending", source = "person") {
  return accepted<Tables<"questions">>(await SERVER.from("questions").insert({ room_id: roomId,
    body: "<script>question canary</script>", status, moderation_source: source }).select("*").single(), "question fixture");
}
async function prepared(workspaceId: string) {
  return accepted<Tables<"rooms">>(await SERVER.rpc("prepare_room", { p_workspace_id: workspaceId, p_code: newRoomCode(), p_name: "Prepared",
    p_moderated: true, p_moderation: "ai", p_ai_allowance: 777, p_request_id: randomUUID(), p_prepared_limit: 20 }), "prepared fixture");
}
// A null recipient is the token close path: no close-email receipt (recipient_hash must be a real hash).
// The generated Args type cannot say an argument is nullable; src/lib/db.ts widens it for app code.
async function closed(roomId: string) { accepted(await SERVER.rpc("close_room", { p_room_id: roomId, p_recipient_hash: null as unknown as string }), "close fixture"); }
const transitions = [
  { route: openRoom, name: "open_room", input: {}, args: {} },
  { route: closeSurvey, name: "close_survey", input: {}, args: { survey_id: randomUUID() } },
  { route: moderateQuestion, name: "moderate_question", input: { action: "approve" }, args: { question_id: randomUUID(), action: "approve" } },
  { route: answerQuestion, name: "answer_question", input: {}, args: { question_id: randomUUID() } },
] as const;

describe.skipIf(!!REASON_TO_SKIP)("L8 stage-2 lifecycle on development Postgres", () => {
  it("isolates every REST/MCP route and binds child IDs to the room even within one organization", async () => {
    const a = await fixture(), b = await fixture();
    for (const { route, name, input, args } of transitions) {
      const foreign = await route(request(a.token, input), context(b.room.code));
      const missing = await route(request(a.token, input), context("ZZZZZZ"));
      expect(foreign.status).toBe(404); expect(missing.status).toBe(404); expect(await foreign.json()).toEqual(await missing.json());
      expect(await rpc(a.token, name, { code: b.room.code, ...args })).toEqual(await rpc(a.token, name, { code: "ZZZZZZ", ...args }));
    }
    const sibling = await makeRoom(a.id), otherQ = await question(sibling.id), otherS = await makeSurvey(sibling.id);
    for (const [route, id, input] of [[closeSurvey, otherS.id, {}], [moderateQuestion, otherQ.id, { action: "approve" }], [answerQuestion, otherQ.id, {}]] as const) {
      const wrong = await route(request(a.token, input), context(a.room.code, id));
      const missing = await route(request(a.token, input), context(a.room.code));
      expect(wrong.status).toBe(404); expect(await wrong.json()).toEqual(await missing.json());
    }
  });
  it("rechecks workspace and child ownership inside all four SQL wrappers", async () => {
    const a = await fixture(), b = await fixture();
    const q = await question(b.room.id), s = await makeSurvey(b.room.id);
    for (const result of [
      await SERVER.rpc("api_open_room", { p_workspace_id: a.id, p_room_id: b.room.id, p_open_limit: 10, p_participant_cap: 1000, p_branding: true }),
      await SERVER.rpc("api_close_survey", { p_workspace_id: a.id, p_room_id: b.room.id, p_survey_id: s.id }),
      await SERVER.rpc("api_moderate_question", { p_workspace_id: a.id, p_room_id: b.room.id, p_question_id: q.id, p_action: "approve" }),
      await SERVER.rpc("api_answer_question", { p_workspace_id: a.id, p_room_id: b.room.id, p_question_id: q.id }),
    ]) { expect(result.error).toMatchObject({ code: "PT404", message: "room_not_found" }); expect(result.status).toBe(404); }
    expect((await SERVER.from("questions").select("status").eq("id", q.id).single()).data?.status).toBe("pending");
    expect((await SERVER.from("surveys").select("status").eq("id", s.id).single()).data?.status).toBe("draft");
  });
  it("closes a survey with visibility atomically, preserves repeats and refuses drafts", async () => {
    const a = await fixture(), s = await makeSurvey(a.room.id, { p_results_public: true }); accepted(await manage("launch_survey", s), "launch fixture");
    const first = await closeSurvey(request(a.token, { show_results: false }), context(a.room.code, s.id));
    expect(first.status).toBe(200); const value = await first.json();
    expect(value.survey).toMatchObject({ id: s.id, status: "closed", results_public: false });
    expect(await (await closeSurvey(request(a.token, { show_results: false }), context(a.room.code, s.id))).json()).toEqual(value);
    const readPublic = async () => (await SERVER.rpc("public_room_snapshot", { p_code: a.room.code })).data as { surveys: { id: string }[] };
    expect((await readPublic()).surveys).toEqual([]);
    const shown = await (await closeSurvey(request(a.token, { show_results: true }), context(a.room.code, s.id))).json();
    expect(shown.survey.results_public).toBe(true); expect((await readPublic()).surveys.map(s => s.id)).toContain(s.id);
    expect((await (await closeSurvey(request(a.token, {}), context(a.room.code, s.id))).json()).survey).toEqual(shown.survey);
    const draft = await makeSurvey(a.room.id);
    const refusal = await closeSurvey(request(a.token, { show_results: false }), context(a.room.code, draft.id));
    expect(refusal.status).toBe(409); expect((await refusal.json()).error.code).toBe("survey_not_live");
    expect((await SERVER.from("surveys").select("status,results_public").eq("id", draft.id).single()).data).toEqual({ status: "draft", results_public: false });
  });
  it("keeps console moderation state rules, AI recovery and idempotent receipts", async () => {
    const a = await fixture(), approve = await question(a.room.id), hide = await question(a.room.id), ai = await question(a.room.id, "hidden", "ai");
    for (const [q, action, status] of [[approve, "approve", "approved"], [hide, "hide", "hidden"], [ai, "approve", "approved"]] as const) {
      const first = await moderateQuestion(request(a.token, { action }), context(a.room.code, q.id));
      expect(first.status).toBe(200); const value = await first.json(); expect(value.question).toEqual({ id: q.id, status });
      expect(JSON.stringify(value)).not.toMatch(/question canary|participant_id|moderation_source/);
      expect(await (await moderateQuestion(request(a.token, { action }), context(a.room.code, q.id))).json()).toEqual(value);
      expect((await SERVER.from("questions").select("moderation_source").eq("id", q.id).single()).data?.moderation_source).toBe("person");
    }
    for (const [q, action] of [[approve, "hide"], [hide, "approve"], [await question(a.room.id, "answered"), "approve"]] as const) {
      const response = await moderateQuestion(request(a.token, { action }), context(a.room.code, q.id));
      expect(response.status).toBe(409); expect((await response.json()).error.code).toBe("question_not_moderatable");
    }
    const raw = await (await qa(request(a.token), context(a.room.code))).json();
    expect(raw.questions.map((q: { id: string }) => q.id)).not.toContain(hide.id);
  });
  it("saves and marks answered together, preserves textless repeats and refuses pending/hidden answers", async () => {
    const a = await fixture(), q = await question(a.room.id, "approved");
    const saved = accepted<Tables<"questions">>(await SERVER.rpc("save_question_answer", { p_room_id: a.room.id, p_question_id: q.id, p_answer: "Existing comment" }), "comment fixture");
    accepted(await SERVER.rpc("set_question_pinned", { p_room_id: a.room.id, p_question_id: q.id, p_pinned: true }), "pin fixture");
    const first = await (await answerQuestion(request(a.token, {}), context(a.room.code, q.id))).json();
    expect(first.question).toMatchObject({ id: q.id, status: "answered", answer: "Existing comment", answered_at: saved.answered_at });
    expect((await SERVER.from("questions").select("pinned").eq("id", q.id).single()).data?.pinned).toBe(false);
    expect(await (await answerQuestion(request(a.token, {}), context(a.room.code, q.id))).json()).toEqual(first);
    const answer = "<script>answer canary</script>";
    const written = await (await answerQuestion(request(a.token, { answer }), context(a.room.code, q.id))).json();
    expect(written.question.answer).toBe(answer); expect(written.question.answered_at).toBeTruthy();
    expect(await (await answerQuestion(request(a.token, { answer }), context(a.room.code, q.id))).json()).toEqual(written);
    expect(await (await answerQuestion(request(a.token, { answer: " " }), context(a.room.code, q.id))).json()).toEqual(written);
    const together = await question(a.room.id, "approved");
    accepted(await SERVER.rpc("set_question_pinned", { p_room_id: a.room.id, p_question_id: together.id, p_pinned: true }), "pin written-answer fixture");
    const marked = await answerQuestion(request(a.token, { answer }), context(a.room.code, together.id));
    expect(marked.status).toBe(200); const markedValue = await marked.json();
    expect(markedValue.question).toMatchObject({ id: together.id, status: "answered", answer, answered_at: expect.any(String) });
    expect((await SERVER.from("questions").select("status,answer_body,pinned").eq("id", together.id).single()).data).toEqual({ status: "answered", answer_body: answer, pinned: false });
    expect(await (await answerQuestion(request(a.token, { answer }), context(a.room.code, together.id))).json()).toEqual(markedValue);
    expect((await answerQuestion(request(a.token, { answer: "x".repeat(1001) }), context(a.room.code, q.id))).status).toBe(400);
    for (const status of ["pending", "hidden"]) {
      const blocked = await question(a.room.id, status);
      for (const input of [{}, { answer: "Try publishing" }]) expect((await answerQuestion(request(a.token, input), context(a.room.code, blocked.id))).status).toBe(409);
      expect((await SERVER.from("questions").select("status,answer_body").eq("id", blocked.id).single()).data).toEqual({ status, answer_body: null });
    }
  });
  it("opens and reopens under current entitlements while retaining AI allowance and stable retries", async () => {
    const a = await fixture(), prep = await prepared(a.id); await closed(a.room.id); billing.paid.add(a.clerkOrgId);
    for (const target of [prep, a.room]) {
      const first = await openRoom(request(a.token, {}), context(target.code)); expect(first.status).toBe(200); const value = await first.json();
      expect(value.room.status).toBe("open");
      expect(await (await openRoom(request(a.token, {}), context(target.code))).json()).toEqual(value);
      const row = await SERVER.from("rooms").select("participant_cap,branding_enabled,ai_question_allowance,closed_at,purge_after").eq("id", target.id).single();
      expect(row.data).toEqual({ participant_cap: 1000, branding_enabled: true, ai_question_allowance: 777, closed_at: null, purge_after: null });
    }
    billing.paid.clear();
    expect((await openRoom(request(a.token, {}), context(a.room.code))).status).toBe(200);
    expect((await SERVER.from("rooms").select("participant_cap,branding_enabled").eq("id", a.room.id).single()).data).toEqual({ participant_cap: 1000, branding_enabled: true });
  });
  it("enforces Free open/reopen limits under contention and permits already-open retries at the limit", async () => {
    const a = await fixture(), prep = await prepared(a.id), wasClosed = await makeRoom(a.id); await closed(wasClosed.id);
    for (const target of [prep, wasClosed]) {
      const refused = await openRoom(request(a.token, {}), context(target.code));
      expect(refused.status).toBe(409); expect((await refused.json()).error.code).toBe("room_limit_reached");
    }
    await closed(a.room.id);
    const responses = await Promise.all([prep, wasClosed].map(target => openRoom(request(a.token, {}), context(target.code))));
    expect(responses.map(response => response.status).sort()).toEqual([200, 409]);
    const index = responses.findIndex(response => response.status === 200), first = await responses[index].json();
    expect(await (await openRoom(request(a.token, {}), context([prep, wasClosed][index].code))).json()).toEqual(first);
    expect((await SERVER.from("rooms").select("id").eq("workspace_id", a.id).eq("status", "open")).data).toHaveLength(1);
  });
  it("calls all four MCP actions using read-supplied IDs and the same REST retry results", async () => {
    const a = await fixture(), q = await question(a.room.id), s = await makeSurvey(a.room.id); accepted(await manage("launch_survey", s), "launch fixture");
    const read = await rpc(a.token, "get_room_qa", { code: a.room.code });
    expect(read.result.structuredContent.questions.map((q: { id: string }) => q.id)).toContain(q.id);
    const approved = await rpc(a.token, "moderate_question", { code: a.room.code, question_id: q.id, action: "approve" });
    expect(approved.result.isError).toBe(false); expect(approved.result.structuredContent.question.status).toBe("approved");
    const answered = await rpc(a.token, "answer_question", { code: a.room.code, question_id: q.id, answer: "Written via MCP" });
    expect(answered.result.isError).toBe(false); expect(answered.result.structuredContent.question.answer).toBe("Written via MCP");
    const surveyRead = await rpc(a.token, "get_survey_results", { code: a.room.code }); expect(surveyRead.result.structuredContent.surveys[0].id).toBe(s.id);
    const survey = await rpc(a.token, "close_survey", { code: a.room.code, survey_id: s.id, show_results: false });
    expect(survey.result.isError).toBe(false); expect(survey.result.structuredContent.survey.status).toBe("closed");
    expect(await (await closeSurvey(request(a.token, { show_results: false }), context(a.room.code, s.id))).json()).toEqual(survey.result.structuredContent);
    await closed(a.room.id);
    const opened = await rpc(a.token, "open_room", { code: a.room.code });
    expect(opened.result.isError).toBe(false); expect(opened.result.structuredContent.room.status).toBe("open");
    expect(await (await openRoom(request(a.token, {}), context(a.room.code))).json()).toEqual(opened.result.structuredContent);
  });
});
