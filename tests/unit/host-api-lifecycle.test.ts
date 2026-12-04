import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
// Real shared handlers, validation and allowlists; fake SQL transport and
// Clerk feature lookup. Development integration owns state/locking semantics.
const mock = vi.hoisted(() => ({ from: vi.fn(), rpc: vi.fn(), entitlements: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ db: () => ({ from: mock.from, rpc: mock.rpc }) }));
vi.mock("@/lib/env", () => ({ env: () => ({ APP_URL: "https://askone.example" }) }));
vi.mock("@/lib/api-entitlements", () => ({ apiEntitlements: mock.entitlements }));
import { apiAnswerQuestion, apiCloseSurvey, apiModerateQuestion, apiOpenRoom } from "@/lib/host-api";
import { FREE, PREMIUM } from "@/lib/plan";
import { apiCloseSurveyInput, apiModerateQuestionInput, apiAnswerQuestionInput, apiOpenRoomInput } from "@/lib/api-contract";
const principal = { workspaceId: randomUUID(), tokenId: randomUUID(), scopes: ["rooms:read", "rooms:write"] };
const room = { id: randomUUID(), code: "ABC123", name: "Room", status: "open", description: null,
  created_at: "2026-10-06T08:00:00Z", opened_at: null, closed_at: null };
const question = { id: randomUUID(), status: "answered", body: "HIDDEN-BODY", participant_id: "PRIVATE",
  answer_body: "<script>plain text</script>", answered_at: "2026-10-06T08:00:00Z" };
function query(data: unknown) {
  const result = { data, error: null };
  return { select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), in: vi.fn().mockReturnThis(),
    maybeSingle: vi.fn().mockResolvedValue(result), then: (resolve: (value: unknown) => unknown) => Promise.resolve(result).then(resolve) };
}
beforeEach(() => {
  vi.clearAllMocks(); mock.entitlements.mockResolvedValue(FREE);
  mock.from.mockImplementation(table => query(table === "workspaces" ? { clerk_org_id: "org-own" } : table === "rooms" ? room : []));
  mock.rpc.mockResolvedValue({ data: question, error: null });
});
describe("four shared token lifecycle implementations", () => {
  it("uses only the owning organization's current capacity/branding when opening", async () => {
    mock.entitlements.mockResolvedValue(PREMIUM); mock.rpc.mockResolvedValue({ data: room, error: null });
    expect(await apiOpenRoom(principal, room.code, {})).toMatchObject({ room: { code: room.code }, join_url: `https://askone.example/r/${room.code}` });
    expect(mock.entitlements).toHaveBeenCalledWith("org-own");
    expect(mock.rpc).toHaveBeenCalledWith("api_open_room", { p_workspace_id: principal.workspaceId, p_room_id: room.id,
      p_open_limit: 10, p_participant_cap: 1000, p_branding: true });
  });
  it("returns only an id/status moderation receipt, even when SQL returns hidden content", async () => {
    mock.rpc.mockResolvedValue({ data: { ...question, status: "hidden" }, error: null });
    const result = await apiModerateQuestion(principal, room.code, question.id, { action: "hide" });
    expect(result.question).toEqual({ id: question.id, status: "hidden" });
    expect(JSON.stringify(result)).not.toMatch(/HIDDEN-BODY|PRIVATE|<script>/);
    expect(mock.rpc).toHaveBeenCalledWith("api_moderate_question", expect.objectContaining({ p_workspace_id: principal.workspaceId,
      p_room_id: room.id, p_question_id: question.id, p_action: "hide" }));
  });
  it("keeps answer text literal, bounds it, and treats absent/blank text as mark-only", async () => {
    const result = await apiAnswerQuestion(principal, room.code, question.id, { answer: "  <script>plain text</script>  " });
    expect(result.question).toEqual({ id: question.id, status: "answered", answer: question.answer_body, answered_at: question.answered_at });
    expect(JSON.stringify(result)).not.toMatch(/HIDDEN-BODY|PRIVATE/);
    expect(mock.rpc).toHaveBeenLastCalledWith("api_answer_question", expect.objectContaining({ p_answer: question.answer_body }));
    for (const input of [{}, { answer: "  " }]) {
      await apiAnswerQuestion(principal, room.code, question.id, input);
      expect(mock.rpc).toHaveBeenLastCalledWith("api_answer_question", expect.objectContaining({ p_answer: undefined }));
    }
    const calls = mock.rpc.mock.calls.length;
    await expect(apiAnswerQuestion(principal, room.code, question.id, { answer: "x".repeat(1001) })).rejects.toThrow();
    expect(mock.rpc).toHaveBeenCalledTimes(calls);
  });
  it("closes and sets visibility through one SQL call, keeping aggregate disclosure", async () => {
    const survey = { id: randomUUID(), kind: "word_cloud", mode: null, status: "closed", question: "One word",
      resultsPublic: false, position: 1, respondents: 0, options: [], words: [], submissions: [{ participantId: randomUUID(), text: "PRIVATE", status: "hidden" }] };
    mock.rpc.mockImplementation(async name => ({ data: name === "api_close_survey" ? survey : { surveys: [survey] }, error: null }));
    const result = await apiCloseSurvey(principal, room.code, survey.id, { show_results: false });
    expect(result.survey).toMatchObject({ status: "closed", results_public: false });
    expect(JSON.stringify(result)).not.toMatch(/PRIVATE|submissions|participantId/);
    expect(mock.rpc).toHaveBeenCalledWith("api_close_survey", { p_workspace_id: principal.workspaceId, p_room_id: room.id,
      p_survey_id: survey.id, p_public: false });
    expect(mock.rpc).toHaveBeenCalledTimes(2); // write plus the existing aggregate read
  });
  it.each(["room_limit_reached", "survey_not_live", "question_not_moderatable", "question_not_commentable"])("exposes distinct 409 lifecycle error %s", async code => {
    mock.rpc.mockResolvedValue({ data: null, error: { message: code } });
    await expect(apiOpenRoom(principal, room.code, {})).rejects.toMatchObject({ status: 409, code });
  });
  it("rejects unowned rooms, malformed child ids and unsupported body fields before SQL", async () => {
    for (const [schema, input] of [[apiCloseSurveyInput, { show_results: "false" }], [apiModerateQuestionInput, { action: "pin" }],
      [apiAnswerQuestionInput, { answer: null }], [apiOpenRoomInput, { moderation: "none" }]] as const) expect(schema.safeParse(input).success).toBe(false);
    await expect(apiModerateQuestion(principal, room.code, "invalid", { action: "approve" })).rejects.toMatchObject({ status: 404 });
    mock.from.mockImplementation(table => query(table === "workspaces" ? { clerk_org_id: "org-own" } : null));
    await expect(apiOpenRoom(principal, "ZZZZZZ", {})).rejects.toMatchObject({ status: 404 });
    expect(mock.rpc).not.toHaveBeenCalled();
  });
});
