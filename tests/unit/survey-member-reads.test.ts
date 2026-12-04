import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Caller } from "@/lib/authz";
import type { resolveRoom } from "@/lib/rooms";
const mocks = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ db: () => ({ rpc: mocks.rpc }) }));
import { listSurveys, surveyResultsForRoom } from "@/lib/member-surveys";

// Real permission and DTO boundaries. SQL supplies mocked aggregates; the live
// integration suite pins survey_results's forged survey-id refusal itself.
const resolved = {
  room: { id: "00000000-0000-4000-8000-000000000001", code: "ABC123" },
  workspace: { id: "workspace-a", kind: "organization", clerk_org_id: "org-a" },
} as NonNullable<Awaited<ReturnType<typeof resolveRoom>>>;
const admin: Caller = { userId: "user-a", orgId: "org-a", orgRole: "org:admin" };
const survey = { kind: "choice", correctOptionId: null, id: "00000000-0000-4000-8000-000000000002", question: "Private question", mode: "single", status: "live", position: 1, resultsPublic: false,
  respondents: 3, options: [
    { id: "00000000-0000-4000-8000-000000000003", label: "A", position: 1, count: 2 },
    { id: "00000000-0000-4000-8000-000000000004", label: "B", position: 2, count: 1 },
  ] };
beforeEach(() => { vi.clearAllMocks(); mocks.rpc.mockResolvedValue({ data: { surveys: [survey] }, error: null }); });

describe("member survey read boundaries", () => {
  it.each(["org:admin", "org:moderator"])("%s reads private counts through the authorized room and strips report-only fields", async orgRole => {
    mocks.rpc.mockResolvedValue({ data: { surveys: [{ ...survey, token_hash: "SECRET", answers: ["SECRET"] }], engaged: 42, participants: 99 }, error: null });
    expect(await listSurveys(resolved, { ...admin, orgRole })).toEqual([survey]);
    expect(mocks.rpc).toHaveBeenCalledExactlyOnceWith("room_report", { p_room_id: resolved.room.id });
  });
  it("refuses foreign and unmapped members before any count query", async () => {
    for (const caller of [{ ...admin, orgId: "org-b" }, { ...admin, orgRole: "org:member" }]) {
      await expect(listSurveys(resolved, caller)).rejects.toThrow("Not allowed");
      await expect(surveyResultsForRoom(resolved, caller, survey.id)).rejects.toThrow("Not allowed");
    }
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
  it("binds an explicitly supplied, possibly forged survey id to the authorized room", async () => {
    mocks.rpc.mockResolvedValue({ data: null, error: { code: "PT404", message: "survey_not_found" } });
    await expect(surveyResultsForRoom(resolved, admin, survey.id)).rejects.toEqual({ code: "PT404", message: "survey_not_found" });
    expect(mocks.rpc).toHaveBeenCalledExactlyOnceWith("survey_results", { p_room_id: resolved.room.id, p_survey_id: survey.id });
  });
  it("requires room:manage for export aggregates even though moderators manage surveys", async () => {
    await expect(surveyResultsForRoom(resolved, { ...admin, orgRole: "org:moderator" }, survey.id)).rejects.toThrow("Not allowed");
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
});
