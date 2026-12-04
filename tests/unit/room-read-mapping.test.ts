import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Tables } from "@/lib/database.types";

// Real room mappers and workspace authorization; database, verified session and
// visitor cookie adapters are mocked. These are not Postgres integration tests.
const mocks = vi.hoisted(() => ({
  from: vi.fn(), rpc: vi.fn(), caller: vi.fn(), entitlements: vi.fn(), token: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ db: () => ({ from: mocks.from, rpc: mocks.rpc }) }));
vi.mock("@/lib/session", () => ({ currentCaller: mocks.caller, currentEntitlements: mocks.entitlements }));
vi.mock("@/lib/visitor", () => ({ visitorTokenHash: mocks.token }));

import { hostRoomView, projectorView, roomView } from "@/lib/rooms";
import { FREE } from "@/lib/plan";
import { PERMISSIONS_BY_ROLE } from "@/lib/authz";
import { feedOptions } from "@/lib/feed";

const now = new Date("2026-09-16T13:30:00Z");
const workspace = { id: "workspace-a", kind: "organization", clerk_org_id: "org-a" };
const emptyReport = {
  participants: 0, engaged: 0, engagedPercent: null, upvotes: 0, askers: 0, votingNow: 0,
  questions: { approved: 0, answered: 0, waiting: 0, hidden: 0 }, surveys: [],
};
type TestRoomRow = Tables<"rooms">;

function roomRow(overrides: Partial<TestRoomRow> = {}): TestRoomRow {
  return {
    id: "room-a", code: "ABC123", name: "Workshop", description: "HOST-NOTE-CANARY",
    duplicated_from: null, branding_enabled: false, status: "open", participant_cap: 100,
    moderation: "manual", ai_question_allowance: null, api_creation_payload: null, moderated: true,
    opened_at: "2026-09-16T13:28:30Z", closed_at: null, purge_after: null,
    created_at: "2026-09-15T10:00:00Z", starts_at: null, starts_tz: null,
    workspace_id: workspace.id, request_id: "REQUEST-ID-CANARY", ...overrides,
  };
}

function readQuery(data: unknown, count?: number) {
  const result = { data, error: null, count };
  return {
    select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(),
    order: vi.fn().mockReturnThis(), limit: vi.fn().mockReturnThis(),
    maybeSingle: vi.fn().mockResolvedValue(result), single: vi.fn().mockResolvedValue(result),
    in: vi.fn().mockResolvedValue(result),
    then: (resolve: (value: typeof result) => unknown, reject?: (reason: unknown) => unknown) => Promise.resolve(result).then(resolve, reject),
  };
}

function mockHostRoom(row: TestRoomRow) {
  // The room arrives with its workspace embedded: one request, not two.
  const rooms = readQuery({ ...row, workspace });
  const workspaces = readQuery(workspace);
  const closeEmails = readQuery(null);
  const stats = readQuery([{ room_id: row.id, here_now: 0, joined_total: 0, question_count: 0, waiting_count: 0, answered_count: 0 }]);
  const questions = readQuery(null, 0);
  mocks.from.mockImplementation((table: string) => {
    if (table === "rooms") return rooms;
    if (table === "workspaces") return workspaces;
    if (table === "room_stats") return stats;
    if (table === "questions") return questions;
    if (table === "close_emails") return closeEmails;
    throw new Error(`Unexpected table: ${table}`);
  });
  return { rooms, workspaces, stats, closeEmails };
}

function snapshot(row: TestRoomRow) {
  return {
    room: {
      code: row.code, name: row.name, status: row.status, cap: row.participant_cap,
      moderated: row.moderated, opened_at: row.opened_at, closed_at: row.closed_at,
      starts_at: row.starts_at, starts_tz: row.starts_tz, here: 2, questionCount: 1,
    },
    questions: [{
      id: "question-a", body: "An audience question", status: "pending", pinned: false,
      vote_count: 1, created_at: "2026-09-16T13:29:00Z", display_name: "Visitor",
      mine: true, voted: true, participant_id: "PARTICIPANT-ID-CANARY", cursor: {},
    }],
    visitorName: "VISITOR-NAME-CANARY", banned: true, bannedUntil: "2026-09-17T13:30:00Z",
    nameBlockedUntil: null, waitingOnModeration: 1,
    answeredCount: 1,
    survey: null,
    surveys: [],
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers();
  vi.setSystemTime(now);
  mocks.caller.mockResolvedValue({ userId: "user-a", orgId: "org-a", orgRole: "org:admin" });
  mocks.entitlements.mockResolvedValue(FREE);
  mocks.token.mockResolvedValue("returned-cookie-hash");
  mocks.rpc.mockImplementation((name: string) => Promise.resolve({ data: name === "room_report" ? emptyReport : [], error: null }));
});
afterEach(() => vi.useRealTimers());

describe("member room mapping", () => {
  it.each(["moderate", "audience", "answered"] as const)("scopes %s feed in SQL before pagination without reading a visitor cookie", async view => {
    mockHostRoom(roomRow());
    const cursor = { bucket: 1, pin: 1, score: -1, time: "123456", id: "00000000-0000-4000-8000-000000000001" };
    const rows = Array.from({ length: 51 }, (_, index) => ({ ...snapshot(roomRow()).questions[0],
      id: `question-${index}`, status: "approved", cursor: { ...cursor, time: String(123456 + index) } }));
    mocks.rpc.mockImplementation((name: string) => Promise.resolve({ data: name === "question_feed" ? rows : emptyReport, error: null }));
    const result = await hostRoomView("ABC123", { sort: "recent", cursor: JSON.stringify(cursor) }, view);
    expect(mocks.rpc).toHaveBeenCalledWith("question_feed", {
      p_room_id: "room-a", p_participant_id: undefined, p_moderator: view !== "audience",
      p_sort: "recent", p_after: cursor, p_limit: 50,
      p_view: view === "moderate" ? "queue" : view === "answered" ? "answered" : "active",
    });
    // undefined is omitted in transport, selecting question_feed's SQL default
    // null. These unit assertions prove the request, not SQL visibility itself.
    expect(mocks.token).not.toHaveBeenCalled();
    expect(result?.questions).toHaveLength(50);
    expect(result?.nextCursor).toBe(JSON.stringify({ ...rows[49].cursor, view }));
    expect(JSON.parse(result!.nextCursor!)).toEqual({
      bucket: 1, pin: 1, score: -1, time: "123505", id: cursor.id, view,
    });
    expect(feedOptions({ cursor: result!.nextCursor! }, view).cursor).toBe(result?.nextCursor);
    expect(feedOptions({ cursor: result!.nextCursor! }, view === "moderate" ? "audience" : "moderate").cursor).toBeNull();
    expect(result?.questions[0].participantId).toBe(view !== "audience" ? "PARTICIPANT-ID-CANARY" : null);
  });

  it("preserves the default member feed for an independently authorized ban-only reader", async () => {
    mockHostRoom(roomRow());
    mocks.caller.mockResolvedValue({ userId: "user-a", orgId: "org-a", orgRole: "org:moderator" });
    const original = PERMISSIONS_BY_ROLE.moderator;
    try {
      PERMISSIONS_BY_ROLE.moderator = ["room:read", "participant:ban"];
      const result = await hostRoomView("ABC123");
      expect(result?.workspace).toMatchObject({ canModerate: false, canBan: true });
      expect(mocks.rpc).toHaveBeenCalledWith("question_feed", expect.objectContaining({ p_moderator: true, p_view: "queue", p_participant_id: undefined }));
    } finally { PERMISSIONS_BY_ROLE.moderator = original; }
  });

  it("requires the same question:moderate permission for the answered route as for its tab", async () => {
    mockHostRoom(roomRow());
    mocks.caller.mockResolvedValue({ userId: "user-a", orgId: "org-a", orgRole: "org:moderator" });
    const original = PERMISSIONS_BY_ROLE.moderator;
    try {
      PERMISSIONS_BY_ROLE.moderator = ["room:read", "participant:ban"];
      expect(await hostRoomView("ABC123", { sort: "top", cursor: null }, "answered")).toBeNull();
      expect(mocks.rpc).not.toHaveBeenCalled();
    } finally { PERMISSIONS_BY_ROLE.moderator = original; }
  });

  it.each(["moderate", "audience", "answered"] as const)("keeps the %s view behind owning-workspace room:read", async view => {
    mockHostRoom(roomRow());
    mocks.caller.mockResolvedValue({ userId: "user-b", orgId: "org-b", orgRole: "org:admin" });
    expect(await hostRoomView("ABC123", { sort: "top", cursor: null }, view)).toBeNull();
    expect(mocks.rpc).not.toHaveBeenCalled();
    expect(mocks.token).not.toHaveBeenCalled();
  });

  it("derives profile custom-page capabilities independently of billing entitlements", async () => {
    mockHostRoom(roomRow());
    mocks.caller.mockResolvedValue({ userId: "user-a", orgId: "org-a", orgRole: "org:moderator" });
    const original = PERMISSIONS_BY_ROLE.moderator;
    try {
      PERMISSIONS_BY_ROLE.moderator = ["room:read", "token:manage"];
      expect((await hostRoomView("ABC123"))?.workspace).toMatchObject({ canTokens: true, canManage: false, plan: "Free" });
      PERMISSIONS_BY_ROLE.moderator = ["room:read", "room:manage"];
      expect((await hostRoomView("ABC123"))?.workspace).toMatchObject({ canTokens: false, canManage: true });
    } finally { PERMISSIONS_BY_ROLE.moderator = original; }
  });

  it("uses one fresh room_report per closed render for both report and survey-management props", async () => {
    mockHostRoom(roomRow({ status: "closed", closed_at: now.toISOString() }));
    const result = { ...emptyReport, participants: 4, engaged: 3, engagedPercent: 75, surveys: [{ kind: "choice", correctOptionId: null,
      id: "00000000-0000-4000-8000-000000000001", question: "Private results", mode: "single", status: "closed", resultsPublic: false,
      position: 1, respondents: 2, options: [
        { id: "00000000-0000-4000-8000-000000000002", label: "First", position: 1, count: 2 },
        { id: "00000000-0000-4000-8000-000000000003", label: "Second", position: 2, count: 0 },
      ],
    }] };
    mocks.rpc.mockImplementation((name: string) => Promise.resolve({ data: name === "room_report" ? result : [], error: null }));
    const first = await hostRoomView("ABC123");
    expect(first?.report).toEqual(result);
    expect(first?.surveys).toBe(first?.report?.surveys);
    expect(mocks.rpc.mock.calls.filter(([name]) => name === "room_report")).toEqual([["room_report", { p_room_id: "room-a" }]]);
    result.surveys[0].respondents = 3;
    const polled = await hostRoomView("ABC123");
    expect(polled?.report?.surveys[0].respondents).toBe(3);
    expect(first?.report?.surveys[0].respondents).toBe(2);
    expect(mocks.rpc.mock.calls.filter(([name]) => name === "room_report")).toHaveLength(2);
  });

  it("room:read alone reads the closed report; survey:manage alone does not read the console", async () => {
    mockHostRoom(roomRow({ status: "closed", closed_at: now.toISOString() }));
    mocks.caller.mockResolvedValue({ userId: "user-a", orgId: "org-a", orgRole: "org:moderator" });
    const original = PERMISSIONS_BY_ROLE.moderator;
    try {
      PERMISSIONS_BY_ROLE.moderator = ["room:read"];
      expect(await hostRoomView("ABC123")).toMatchObject({ report: emptyReport, surveys: [], workspace: { canSurvey: false, canManage: false } });
      expect(mocks.rpc.mock.calls.filter(([name]) => name === "room_report")).toHaveLength(1);
      mocks.rpc.mockClear();
      PERMISSIONS_BY_ROLE.moderator = ["survey:manage"];
      expect(await hostRoomView("ABC123")).toBeNull();
      expect(mocks.rpc).not.toHaveBeenCalled();
    } finally { PERMISSIONS_BY_ROLE.moderator = original; }
  });

  it.each(["open", "prepared"])("keeps the Report absent in %s rooms", async status => {
    mockHostRoom(roomRow({ status, opened_at: status === "prepared" ? null : now.toISOString() }));
    expect((await hostRoomView("ABC123"))?.report).toBeNull();
    expect(mocks.rpc.mock.calls.filter(([name]) => name === "room_report")).toHaveLength(1);
  });

  it("returns no closed report for another workspace", async () => {
    mockHostRoom(roomRow({ status: "closed", closed_at: now.toISOString() }));
    mocks.caller.mockResolvedValue({ userId: "user-b", orgId: "org-b", orgRole: "org:admin" });
    expect(await hostRoomView("ABC123")).toBeNull();
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it.each(["org:admin", "org:moderator"])("exposes canSurvey from survey:manage for %s on Free", async orgRole => {
    mockHostRoom(roomRow());
    mocks.caller.mockResolvedValue({ userId: "user-a", orgId: "org-a", orgRole });
    expect((await hostRoomView("ABC123"))?.workspace).toMatchObject({ canSurvey: true, canManage: orgRole === "org:admin" });
  });

  it.each([
    { starts_at: null, starts_tz: null },
    { starts_at: "2026-09-17T16:00:00Z", starts_tz: "Europe/Warsaw" },
  ])("preserves prepared state and schedule $starts_at without elapsed epoch time", async (schedule) => {
    const row = roomRow({ status: "prepared", opened_at: null, ...schedule });
    const queries = mockHostRoom(row);
    const view = await hostRoomView("abc123");
    expect(view?.room).toMatchObject({
      status: "prepared", cap: null, openFor: null, openedAt: null,
      createdAt: row.created_at, startsAt: schedule.starts_at, startsTz: schedule.starts_tz,
      description: "HOST-NOTE-CANARY",
    });
    expect(queries.rooms.eq).toHaveBeenCalledWith("code", "ABC123");
    expect(queries.rooms.select.mock.calls[0][0]).toContain("created_at, starts_at, starts_tz");
    expect(queries.rooms.select.mock.calls[0][0]).toContain("workspace:workspaces!rooms_workspace_id_fkey(id, kind, clerk_org_id)");
    expect(mocks.from).not.toHaveBeenCalledWith("workspaces");
    expect(view?.room).not.toHaveProperty("workspace");
    expect(view).toMatchObject({ questions: [], nextCursor: null, room: { here: 0, questionCount: 0, waiting: 0, joinedTotal: 0 } });
    expect(mocks.rpc).toHaveBeenCalledExactlyOnceWith("room_report", { p_room_id: row.id });
    expect(queries.stats.in).not.toHaveBeenCalled();
  });

  it.each([
    { status: "open", closed_at: null, expectedElapsed: "1 min", expectedClosed: null },
    { status: "closed", closed_at: "2026-09-16T13:29:30Z", expectedElapsed: "—", expectedClosed: "Sep 16" },
  ])("preserves $status status, stamped cap and existing labels", async ({ status, closed_at, expectedElapsed, expectedClosed }) => {
    mockHostRoom(roomRow({ status, closed_at }));
    expect((await hostRoomView("ABC123"))?.room).toMatchObject({
      status, cap: 100, openFor: expectedElapsed, closedOn: expectedClosed,
      openedAt: "2026-09-16T13:28:30Z", startsAt: null, startsTz: null,
    });
  });

  it("keeps absent raw opening time null instead of manufacturing elapsed time", async () => {
    mockHostRoom(roomRow({ opened_at: null }));
    expect((await hostRoomView("ABC123"))?.room).toMatchObject({ openedAt: null, openFor: null });
  });

  it("rejects unexpected runtime status", async () => {
    mockHostRoom(roomRow({ status: "future" }));
    await expect(hostRoomView("ABC123")).rejects.toThrow("invalid_room_status");
  });

  it("refuses a prepared room belonging to another workspace before reading questions or stats", async () => {
    const queries = mockHostRoom(roomRow({ status: "prepared", opened_at: null }));
    mocks.caller.mockResolvedValue({ userId: "user-b", orgId: "org-b", orgRole: "org:admin" });
    expect(await hostRoomView("ABC123")).toBeNull();
    expect(mocks.rpc).not.toHaveBeenCalled();
    expect(queries.stats.in).not.toHaveBeenCalled();
    expect(mocks.entitlements).not.toHaveBeenCalled();
  });
});

describe("public snapshot mapping", () => {
  const survey = { kind: "choice", correctOptionId: null,
    id: "00000000-0000-4000-8000-000000000001", question: "Shared survey", mode: "single", status: "live", resultsPublic: false,
    options: [
      { id: "00000000-0000-4000-8000-000000000002", label: "First", position: 1, count: 934967 },
      { id: "00000000-0000-4000-8000-000000000003", label: "Second", position: 2, count: 0 },
    ], respondents: 934967, mine: [], participant_ids: ["PRIVATE-PARTICIPANT"],
  };

  it("mints an audience cursor that only the public live view accepts", async () => {
    const source = snapshot(roomRow());
    const cursor = { bucket: 1, pin: 1, score: -1, time: "123456", id: "00000000-0000-4000-8000-000000000001" };
    const questions = Array.from({ length: 51 }, (_, index) => ({ ...source.questions[0],
      id: `question-${index}`, status: "approved", cursor: { ...cursor, time: String(123456 + index) } }));
    mocks.rpc.mockResolvedValue({ data: { ...source, banned: false, questions, survey: null }, error: null });
    const result = await roomView("ABC123");
    const minted = JSON.parse(result!.nextCursor!);
    expect(minted).toEqual({ bucket: 1, pin: 1, score: -1, time: "123505", id: cursor.id, view: "audience" });
    const options = feedOptions({ sort: "top", cursor: result!.nextCursor! });
    expect(options.cursor).toBe(result?.nextCursor);
    expect(feedOptions({ cursor: result!.nextCursor! }, "audience").cursor).toBe(result?.nextCursor);
    expect(feedOptions({ cursor: result!.nextCursor! }, "moderate").cursor).toBeNull();
    await roomView("ABC123", options);
    expect(mocks.rpc).toHaveBeenLastCalledWith("public_room_snapshot", {
      p_code: "ABC123", p_token_hash: "returned-cookie-hash", p_sort: "top", p_after: minted, p_limit: 50, p_view: "active",
    });
  });

  it.each([false, true])("never forwards unanswered live counts on audience or projector with resultsPublic=%s", async resultsPublic => {
    const raw = { ...survey, resultsPublic };
    const source = { ...snapshot(roomRow()), banned: false, survey: raw, surveys: [raw] };
    mocks.rpc.mockResolvedValue({ data: source, error: null });
    const audience = await roomView("ABC123"), wall = await projectorView("ABC123");
    expect(audience?.survey).toEqual(wall?.survey);
    expect(audience?.survey).toHaveProperty("options", expect.any(Array));
    expect(audience?.survey?.kind !== "word_cloud" && audience?.survey?.options).toHaveLength(2);
    for (const view of [audience, wall]) {
      expect(JSON.stringify(view)).not.toContain("934967");
      expect(JSON.stringify(view)).not.toContain("PRIVATE-PARTICIPANT");
      expect(view?.survey).not.toHaveProperty("respondents");
    }
  });

  it("allowlists only the opaque logo key, never its owner or byte payload", async () => {
    const source = snapshot(roomRow());
    const key = "00000000-0000-4000-8000-000000000099";
    mocks.rpc.mockResolvedValue({ data: { ...source, room: { ...source.room, logoKey: key,
      workspace_id: "PRIVATE-LOGO-OWNER", bytes: "PRIVATE-LOGO-BYTES", branding_enabled: true } }, error: null });
    const view = await roomView("ABC123");
    expect(view?.room.logoKey).toBe(key);
    expect(JSON.stringify(view)).not.toMatch(/PRIVATE-LOGO|branding_enabled|workspace_id/);
  });

  it("reveals answered live totals to the audience while the projector supplies no identity", async () => {
    const source = { ...snapshot(roomRow()), banned: false };
    mocks.rpc.mockImplementation((_name: string, args: { p_token_hash?: string }) => Promise.resolve({
      data: { ...source, survey: { ...survey, resultsPublic: true, mine: args.p_token_hash ? [survey.options[0].id] : [] },
        surveys: [{ ...survey, resultsPublic: true, mine: args.p_token_hash ? [survey.options[0].id] : [] }] }, error: null,
    }));
    expect((await roomView("ABC123"))?.survey).toMatchObject({ disclosure: { state: "visible", aggregate: { respondents: 934967 } }, mine: [survey.options[0].id] });
    mocks.token.mockClear();
    const wall = await projectorView("ABC123");
    expect(wall?.survey).toHaveProperty("mine", []);
    expect(wall?.survey).not.toHaveProperty("respondents");
    expect(JSON.stringify(wall)).not.toContain("934967");
    expect(mocks.token).not.toHaveBeenCalled();
    expect(mocks.rpc).toHaveBeenLastCalledWith("public_room_snapshot", {
      p_code: "ABC123", p_token_hash: undefined, p_sort: "top", p_after: undefined, p_limit: 8,
    });
  });

  it("keeps closed revealed totals on audience and projector for a visitor who never answered", async () => {
    const closed = { ...survey, status: "closed", resultsPublic: true };
    mocks.rpc.mockResolvedValue({ data: { ...snapshot(roomRow()), banned: false, survey: closed, surveys: [closed] }, error: null });
    for (const view of [await roomView("ABC123"), await projectorView("ABC123")]) {
      expect(view?.survey).toMatchObject({ status: "closed", mine: [], disclosure: { state: "visible", aggregate: { respondents: 934967, options: [{ count: 934967 }, { count: 0 }] } } });
    }
  });

  it("shrinks only the projector question list to five while a survey is visible", async () => {
    const base = snapshot(roomRow());
    const questions = Array.from({ length: 8 }, (_, index) => ({ ...base.questions[0], id: `q-${index}` }));
    mocks.rpc.mockResolvedValue({ data: { ...base, banned: false, survey, surveys: [survey], questions }, error: null });
    expect((await roomView("ABC123"))?.questions).toHaveLength(8);
    expect((await projectorView("ABC123"))?.questions).toHaveLength(5);
    mocks.rpc.mockResolvedValue({ data: { ...base, banned: false, survey: null, surveys: [], questions }, error: null });
    expect((await projectorView("ABC123"))?.questions).toHaveLength(8);
  });

  it.each([
    { starts_at: null, starts_tz: null },
    { starts_at: "2026-09-17T16:00:00Z", starts_tz: "Europe/Warsaw" },
  ])("allowlists prepared schedule $starts_at and removes all participant state", async (schedule) => {
    const source = snapshot(roomRow({ status: "prepared", opened_at: null, ...schedule }));
    mocks.rpc.mockResolvedValue({ data: {
      ...source,
      room: { ...source.room, description: "HOST-NOTE-CANARY", id: "ROOM-ID-CANARY", workspace_id: "WORKSPACE-ID-CANARY" },
      survey: { question: "PRIVATE-SURVEY-CANARY" },
      surveys: [{ question: "PRIVATE-SURVEY-CANARY" }],
      participant: { token_hash: "TOKEN-HASH-CANARY" },
    }, error: null });
    expect(await roomView("ABC123")).toEqual({
      room: {
        code: "ABC123", name: "Workshop", status: "prepared", here: 0, logoKey: null, cap: null,
        questionCount: 0, moderated: true, openFor: null, closedOn: null,
        startsAt: schedule.starts_at, startsTz: schedule.starts_tz,
      },
      questions: [], nextCursor: null, answeredCount: 0, visitorName: null, banned: false, banExpiresAt: null,
      nameBlockedUntil: null, waitingOnModeration: 0,
      survey: null, surveys: [],
    });
    expect(mocks.rpc).toHaveBeenCalledWith("public_room_snapshot", {
      p_code: "ABC123", p_token_hash: "returned-cookie-hash", p_sort: "top", p_after: undefined, p_limit: 50, p_view: "active",
    });
    expect(mocks.caller).not.toHaveBeenCalled();
  });

  it.each([
    { status: "open", closed_at: null, expectedElapsed: "1 min", expectedClosed: null },
    { status: "closed", closed_at: "2026-09-16T13:29:30Z", expectedElapsed: "-", expectedClosed: "Sep 16" },
  ])("keeps $status data and visitor state while removing internal question identities", async ({ status, closed_at, expectedElapsed, expectedClosed }) => {
    const source = snapshot(roomRow({ status, closed_at }));
    source.banned = false;
    mocks.rpc.mockResolvedValue({ data: source, error: null });
    const view = await roomView("ABC123");
    expect(view?.room).toMatchObject({ status, cap: 100, openFor: expectedElapsed, closedOn: expectedClosed });
    expect(view).toMatchObject({ visitorName: "VISITOR-NAME-CANARY", banned: false, banExpiresAt: null,
      nameBlockedUntil: null, waitingOnModeration: 1 });
    expect(view?.questions[0]).toMatchObject({ mine: true, voted: true, participantId: null });
    expect(JSON.stringify(view)).not.toContain("PARTICIPANT-ID-CANARY");
  });

  it("maps only the active visitor-scoped naming-block expiry", async () => {
    const source = { ...snapshot(roomRow()), banned: false, nameBlockedUntil: "2026-09-17T13:30:00Z" };
    mocks.rpc.mockResolvedValue({ data: source, error: null });
    expect(await roomView("ABC123")).toMatchObject({
      visitorName: "VISITOR-NAME-CANARY", nameBlockedUntil: "2026-09-17T13:30:00Z",
    });
  });

  it("keeps null raw fields null in an opened snapshot", async () => {
    const source = snapshot(roomRow({ opened_at: null }));
    mocks.rpc.mockResolvedValue({ data: { ...source, room: { ...source.room, cap: null } }, error: null });
    expect((await roomView("ABC123"))?.room).toMatchObject({ cap: null, openFor: null });
  });

  it("rejects unexpected runtime status", async () => {
    mocks.rpc.mockResolvedValue({ data: snapshot(roomRow({ status: "future" })), error: null });
    await expect(roomView("ABC123")).rejects.toThrow("invalid_room_status");
  });

  it("uses the same prepared mapping for the projector without reading or forwarding a visitor cookie", async () => {
    mocks.rpc.mockResolvedValue({ data: snapshot(roomRow({ status: "prepared", opened_at: null })), error: null });
    expect(await projectorView("ABC123")).toMatchObject({ room: { status: "prepared", cap: null, openFor: null }, questions: [] });
    expect(mocks.token).not.toHaveBeenCalled();
    expect(mocks.rpc).toHaveBeenCalledWith("public_room_snapshot", {
      p_code: "ABC123", p_token_hash: undefined, p_sort: "top", p_after: undefined, p_limit: 8,
    });
  });

  it("preserves a missing room result", async () => {
    mocks.rpc.mockResolvedValue({ data: null, error: null });
    expect(await roomView("ABSENT")).toBeNull();
    expect(await projectorView("ABSENT")).toBeNull();
  });
});
