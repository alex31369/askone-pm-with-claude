import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { Caller } from "@/lib/authz";
import { NotAllowed } from "@/lib/authz";
import type { Database, Tables } from "@/lib/database.types";
import { FREE } from "@/lib/plan";
import { REASON_TO_SKIP, SERVER, dropWorkspaces, fakeHash, makeParticipant, makeRoom, makeWorkspace, statusOf } from "./support/project";

const request = vi.hoisted(() => ({ cookie: "", cookieReads: 0, caller: null as Caller | null, set: [] as { name: string; value: string }[] }));
vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({
  headers: async () => new Headers({ "x-askone-zoom-host-surface": "zoom", origin: "https://askone.test", host: "askone.test",
    "x-nf-client-connection-ip": "203.0.113.11" }),
  cookies: async () => ({ get: (name: string) => {
    request.cookieReads++; return name === "askone_zoom_host" ? { value: request.cookie } : undefined;
  }, set: (name: string, value: string) => { request.set.push({ name, value }); } }),
}));
vi.mock("@/lib/db", () => ({ db: () => SERVER }));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));
vi.mock("@/lib/env", () => ({ env: () => ({ APP_URL: "https://askone.test",
  PARTICIPANT_COOKIE_SECRET: "zoom-integration-cookie-key-".repeat(3), API_TOKEN_PEPPER: "zoom-integration-pepper-".repeat(3) }) }));
vi.mock("@/lib/session", () => ({ currentCaller: async () => request.caller, currentEntitlements: async () => FREE }));
import { hashZoomHandoffTicket, hashZoomKeepTicket, hashZoomStartActor, mintZoomKeepTicket, readZoomHostCookie, signZoomHostCookie } from "@/lib/zoom-host-crypto";
import { closeZoomRoom, issueZoomHostHandoff, moderateZoomQuestion, redeemZoomHostHandoff, requireZoomHost, zoomHostPanel, ZoomResourceNotFound } from "@/lib/zoom-host";
import { keepZoomRooms, previewZoomKeep, ZoomKeepSignInRequired, ZoomKeepTargetChanged, ZoomKeepUnavailable } from "@/lib/zoom-keep";
import { hostRoomView } from "@/lib/rooms";
import { zoomCloseSurvey, zoomCreateSurvey, zoomHideSurveyText, zoomLaunchSurvey } from "@/app/embed/zoom/actions";
import { zoomHostSurveys } from "@/lib/zoom-host";
import { newSurveyInput, type SurveyInput } from "@/lib/validation";
import { newRoomCode } from "@/lib/room-code";
import { TEST_ZOOM_CLIENT_SECRET } from "../support/zoom-context";

// Real migrated dev Postgres, RPC transactions and application authorization.
// Fake: incoming Next request/Zoom credential, Clerk caller/features and clock
// fixtures. No Zoom SDK, Clerk login, AI vendor or browser. Every fixture row
// is owned/removed by this suite; global-limit seeds add and remove their own
// ledger UUIDs instead of overwriting a shared aggregate counter.
type StartArgs = Database["public"]["Functions"]["start_zoom_room"]["Args"];
type StartResult = { kind: "started"; room: Tables<"rooms"> } |
  { kind: "confirmation"; room: { id: string; code: string; name: string; questionCount: number } } |
  { kind: "limited"; limit: string; retryAfter: number };
type User = { hash: string; dayHash: string; ipHash: string };
const pepper = "zoom-integration-pepper-".repeat(3), cookieKey = "zoom-integration-cookie-key-".repeat(3);
const day = () => new Date().toISOString().slice(0, 10);

describe.skipIf(REASON_TO_SKIP)("L1 anonymous Zoom room transactions", () => {
  const workspaces = new Set<string>(), usageIds = new Set<string>();
  beforeAll(() => vi.stubEnv("ZOOM_CLIENT_SECRET", TEST_ZOOM_CLIENT_SECRET));
  afterAll(() => vi.unstubAllEnvs());
  afterEach(async () => {
    const ids = [...usageIds];
    for (let i = 0; i < ids.length; i += 75) {
      const deleted = await SERVER.from("zoom_start_usage").delete().in("request_id", ids.slice(i, i + 75));
      expect(deleted.error, "owned Zoom counter cleanup").toBeNull();
    }
    await dropWorkspaces([...workspaces]); workspaces.clear(); usageIds.clear();
    request.cookie = ""; request.cookieReads = 0; request.caller = null;
  });
  function user(ipHash = fakeHash()): User {
    const hash = fakeHash();
    return { hash, dayHash: hashZoomStartActor(hash, day(), "user", pepper), ipHash };
  }
  async function start(actor: User, over: Partial<StartArgs> = {}) {
    const args: StartArgs = { p_user_hash: actor.hash, p_user_day_hash: actor.dayHash, p_ip_day_hash: actor.ipHash,
      p_day: day(), p_code: newRoomCode(), p_local_time: "14:05", p_request_id: randomUUID(), ...over };
    usageIds.add(args.p_request_id);
    const result = await SERVER.rpc("start_zoom_room", args);
    expect(result.error, "start_zoom_room must exist (apply L1 migration first)").toBeNull();
    const value = result.data as unknown as StartResult;
    if (value.kind === "started") workspaces.add(value.room.workspace_id);
    return value;
  }
  async function opened(actor: User, over: Partial<StartArgs> = {}) {
    const result = await start(actor, over); expect(result.kind).toBe("started");
    if (result.kind !== "started") throw new Error("fixture did not start a room");
    return result.room;
  }
  async function ledger(count: number, actor: User, over: Partial<Tables<"zoom_start_usage">> = {}) {
    const rows = Array.from({ length: count }, () => ({ request_id: randomUUID(), day: day(),
      user_day_hash: actor.dayHash, ip_day_hash: actor.ipHash, ...over }));
    rows.forEach(row => usageIds.add(row.request_id));
    const result = await SERVER.from("zoom_start_usage").insert(rows); expect(result.error).toBeNull();
  }
  async function ticket(actor: User, room: Tables<"rooms">) {
    const secret = mintZoomKeepTicket(), hash = hashZoomKeepTicket(secret)!;
    const result = await SERVER.rpc("issue_zoom_keep_ticket", { p_user_hash: actor.hash, p_room_id: room.id, p_ticket_hash: hash });
    expect(result.error).toBeNull(); expect(result.data).not.toBeNull();
    return { secret, hash, row: result.data! };
  }
  async function organization() {
    const workspace = await makeWorkspace(); workspaces.add(workspace.id);
    request.caller = { userId: "user_fixture", orgId: workspace.clerkOrgId, orgRole: "org:admin" };
    return workspace;
  }
  function asHost(actor: User) { request.cookie = signZoomHostCookie(actor.hash, cookieKey); }
  function denied(result: { status: number; error: { code: string; message: string } | null }, message = "room_not_found") {
    expect(result.status).toBe(404); expect(result.error?.code).toBe("PT404"); expect(result.error?.message).toBe(message);
  }

  it("creates only a hash-owned workspace and an AI room with Free caps; concurrent retries spend once", async () => {
    const actor = user(), requestId = randomUUID();
    const [first, second] = await Promise.all([opened(actor, { p_request_id: requestId }), opened(actor, { p_request_id: requestId })]);
    expect(second).toEqual(first);
    expect(first).toMatchObject({ id: requestId, name: "Q&A, 14:05", moderation: "ai", moderated: true,
      participant_cap: FREE.participantCap, ai_question_allowance: FREE.aiQuestionLimit, branding_enabled: false });
    const workspace = await SERVER.from("workspaces").select("*").eq("id", first.workspace_id).single();
    expect(workspace.error).toBeNull(); expect(workspace.data).toMatchObject({ kind: "zoom", zoom_user_hash: actor.hash, clerk_org_id: null, clerk_user_id: null });
    const usage = await SERVER.from("zoom_start_usage").select("*").eq("user_day_hash", actor.dayHash);
    expect(usage.error).toBeNull(); expect(usage.data).toHaveLength(1); expect(JSON.stringify(usage.data)).not.toContain(actor.hash);
    const close = await SERVER.rpc("close_zoom_room", { p_user_hash: actor.hash, p_room_id: first.id }); expect(close.error).toBeNull();
    const replay = await opened(actor, { p_request_id: requestId }); expect(replay.status).toBe("closed");
    const conflict = await SERVER.rpc("start_zoom_room", { p_user_hash: actor.hash, p_user_day_hash: actor.dayHash,
      p_ip_day_hash: actor.ipHash, p_day: day(), p_code: newRoomCode(), p_local_time: "14:06", p_request_id: requestId });
    expect(conflict.error?.message).toBe("request_conflict");
  });

  it("requires confirmation of the actual open room and reports all its questions without spending a start", async () => {
    const actor = user(), previous = await opened(actor);
    const inserted = await SERVER.from("questions").insert([{ room_id: previous.id, body: "waiting", status: "pending" },
      { room_id: previous.id, body: "hidden", status: "hidden" }]); expect(inserted.error).toBeNull();
    const warning = await start(actor);
    expect(warning).toEqual({ kind: "confirmation", room: { id: previous.id, code: previous.code, name: previous.name, questionCount: 2 } });
    const stillOpen = await SERVER.from("rooms").select("status").eq("id", previous.id).single(); expect(stillOpen.data?.status).toBe("open");
    const next = await opened(actor, { p_confirm_room_id: previous.id });
    const closed = await SERVER.from("rooms").select("status,closed_at,purge_after").eq("id", previous.id).single();
    expect(closed.error).toBeNull(); expect(closed.data?.status).toBe("closed");
    expect(Date.parse(closed.data!.purge_after!) - Date.parse(closed.data!.closed_at!)).toBe(7 * 86_400_000);
    const stale = await start(actor, { p_confirm_room_id: previous.id });
    expect(stale).toMatchObject({ kind: "confirmation", room: { id: next.id } });
    const usage = await SERVER.from("zoom_start_usage").select("request_id").eq("user_day_hash", actor.dayHash);
    expect(usage.error).toBeNull(); expect(usage.data).toHaveLength(2);
  });

  it("serializes different start intents for one user without silently replacing their room", async () => {
    const actor = user();
    const results = await Promise.all([start(actor), start(actor)]);
    expect(results.filter(r => r.kind === "started")).toHaveLength(1);
    const accepted = results.find(r => r.kind === "started");
    if (accepted?.kind !== "started") throw new Error("no start accepted");
    expect(results.find(r => r.kind === "confirmation")).toMatchObject({ kind: "confirmation", room: { id: accepted.room.id } });
    const open = await SERVER.from("rooms").select("id").eq("workspace_id", accepted.room.workspace_id).eq("status", "open");
    expect(open.error).toBeNull(); expect(open.data).toEqual([{ id: accepted.room.id }]);
    const usage = await SERVER.from("zoom_start_usage").select("request_id").eq("user_day_hash", actor.dayHash);
    expect(usage.error).toBeNull(); expect(usage.data).toHaveLength(1);
  });

  it("rolls back the close and quota spend if a generated code collides, then retries the same intent", async () => {
    const actor = user(), previous = await opened(actor), foreign = await opened(user()), requestId = randomUUID();
    const collision = await SERVER.rpc("start_zoom_room", { p_user_hash: actor.hash, p_user_day_hash: actor.dayHash,
      p_ip_day_hash: actor.ipHash, p_day: day(), p_code: foreign.code, p_local_time: "14:05",
      p_request_id: requestId, p_confirm_room_id: previous.id });
    expect(collision.error?.code).toBe("23505"); expect(collision.error?.message).toContain("rooms_code_key");
    const stillOpen = await SERVER.from("rooms").select("status").eq("id", previous.id).single();
    expect(stillOpen.error).toBeNull(); expect(stillOpen.data?.status).toBe("open");
    const usage = await SERVER.from("zoom_start_usage").select("request_id").eq("request_id", requestId);
    expect(usage.error).toBeNull(); expect(usage.data).toEqual([]);
    const retry = await opened(actor, { p_request_id: requestId, p_confirm_room_id: previous.id });
    expect(retry.id).toBe(requestId);
    const closed = await SERVER.from("rooms").select("status").eq("id", previous.id).single(); expect(closed.data?.status).toBe("closed");
  });

  it("enforces ten starts per user across close/keep and refuses a midnight mismatch", async () => {
    const actor = user(); let room = await opened(actor);
    for (let n = 1; n < 10; n++) room = await opened(actor, { p_confirm_room_id: room.id });
    expect(await start(actor, { p_confirm_room_id: room.id })).toMatchObject({ kind: "limited", limit: "user", retryAfter: expect.any(Number) });
    const keepTicket = await ticket(actor, room), target = await organization();
    const kept = await keepZoomRooms(keepTicket.secret); expect(kept.moved).toBe(10);
    expect(await start(actor)).toMatchObject({ kind: "limited", limit: "user" });
    const todayRows = await SERVER.from("rooms").select("status").eq("workspace_id", target.id).eq("status", "open");
    expect(todayRows.data).toHaveLength(1);
    const changedDay = await SERVER.rpc("start_zoom_room", { p_user_hash: actor.hash, p_user_day_hash: actor.dayHash,
      p_ip_day_hash: actor.ipHash, p_day: "2000-01-01", p_code: newRoomCode(), p_local_time: "14:05", p_request_id: randomUUID() });
    expect(changedDay.error?.message).toBe("zoom_day_changed");
  });

  it("serializes the shared IP boundary so two users cannot take start thirty", async () => {
    const a = user(), b = user(a.ipHash);
    await ledger(29, user(a.ipHash));
    const results = await Promise.all([start(a), start(b)]);
    expect(results.filter(r => r.kind === "started")).toHaveLength(1);
    expect(results.filter(r => r.kind === "limited")).toEqual([expect.objectContaining({ limit: "ip", retryAfter: expect.any(Number) })]);
  });

  it("serializes the global circuit breaker at five hundred with owned ledger fixtures", async () => {
    const prior = await SERVER.from("zoom_start_usage").select("request_id", { count: "exact", head: true }).eq("day", day());
    expect(prior.error).toBeNull(); expect(prior.count!).toBeLessThan(499);
    // Each seed gets a distinct user and IP to isolate the global limit. They
    // are our UUIDs and cleanup never edits anyone else's counter row.
    const rows = Array.from({ length: 499 - prior.count! }, () => ({ request_id: randomUUID(), day: day(),
      user_day_hash: fakeHash(), ip_day_hash: fakeHash() }));
    rows.forEach(row => usageIds.add(row.request_id));
    const seed = await SERVER.from("zoom_start_usage").insert(rows); expect(seed.error).toBeNull();
    const results = await Promise.all([start(user()), start(user())]);
    expect(results.filter(r => r.kind === "started")).toHaveLength(1);
    expect(results.filter(r => r.kind === "limited")).toEqual([expect.objectContaining({ limit: "global" })]);
  });

  it("refuses foreign close, approval, hide, ticket and private panel reads; a Clerk member holds no Zoom authority", async () => {
    const a = user(), b = user(), own = await opened(a), foreign = await opened(b);
    const inserted = await SERVER.from("questions").insert({ room_id: foreign.id, body: "private B question", status: "pending" }).select("id").single();
    expect(inserted.error).toBeNull(); const questionId = inserted.data!.id;
    denied(await SERVER.rpc("close_zoom_room", { p_user_hash: a.hash, p_room_id: foreign.id }));
    for (const approve of [true, false]) denied(await SERVER.rpc("moderate_zoom_question", { p_user_hash: a.hash,
      p_room_id: foreign.id, p_question_id: questionId, p_approve: approve }));
    denied(await SERVER.rpc("moderate_zoom_question", { p_user_hash: a.hash, p_room_id: own.id,
      p_question_id: questionId, p_approve: true }), "question_not_moderatable");
    denied(await SERVER.rpc("issue_zoom_keep_ticket", { p_user_hash: a.hash, p_room_id: foreign.id, p_ticket_hash: fakeHash() }));
    const privatePanel = await SERVER.rpc("zoom_host_panel", { p_user_hash: a.hash, p_code: foreign.code });
    expect(privatePanel.error).toBeNull(); expect(privatePanel.data).toBeNull();
    asHost(a);
    for (const code of [foreign.code, "ZZZ999"]) await expect(requireZoomHost(code)).rejects.toThrow(ZoomResourceNotFound);
    const member = await organization();
    expect(request.caller?.orgId).toBe(member.clerkOrgId);
    expect(await hostRoomView(own.code)).toBeNull(); expect(await hostRoomView(foreign.code)).toBeNull();
    expect(await statusOf(questionId)).toBe("pending");
  });

  it("holds uncertain, quota-spent and unavailable AI questions; host decisions win and retry idempotently", async () => {
    const actor = user(), room = await opened(actor), participant = await makeParticipant(room.id);
    const body = "<script>kept as plain text</script>";
    const question = await SERVER.rpc("ask_question", { p_room_id: room.id, p_participant_id: participant,
      p_body: body, p_request_id: randomUUID(), p_ai_allowance: FREE.aiQuestionLimit });
    expect(question.error).toBeNull(); expect(question.data?.status).toBe("pending");
    const uncertain = await SERVER.rpc("complete_ai_moderation", { p_room_id: room.id, p_question_id: question.data!.id,
      p_status: "pending", p_model: "fixture-model", p_probability: 0.61 }); expect(uncertain.error).toBeNull();
    asHost(actor);
    expect((await zoomHostPanel(room.code)).waiting).toEqual([{ id: question.data!.id, text: body, byName: null }]);
    await moderateZoomQuestion(room.code, question.data!.id, true); await moderateZoomQuestion(room.code, question.data!.id, true);
    const late = await SERVER.rpc("complete_ai_moderation", { p_room_id: room.id, p_question_id: question.data!.id,
      p_status: "hidden", p_model: "fixture-model", p_probability: 0.99 }); expect(late.error).toBeNull();
    expect(await statusOf(question.data!.id)).toBe("approved");
    const unavailable = await SERVER.rpc("ask_question", { p_room_id: room.id, p_participant_id: participant,
      p_body: "Provider unavailable", p_request_id: randomUUID(), p_ai_allowance: FREE.aiQuestionLimit }); expect(unavailable.error).toBeNull();
    const released = await SERVER.rpc("release_ai_moderation", { p_room_id: room.id, p_question_id: unavailable.data!.id });
    expect(released.error).toBeNull(); expect(released.data).toMatchObject({ status: "pending", moderation_source: "person" });
    const spend = await SERVER.from("ai_moderation_usage").update({ count: FREE.aiQuestionLimit }).eq("workspace_id", room.workspace_id).eq("day", day());
    expect(spend.error).toBeNull();
    const quota = await SERVER.rpc("ask_question", { p_room_id: room.id, p_participant_id: participant,
      p_body: "Allowance spent", p_request_id: randomUUID(), p_ai_allowance: FREE.aiQuestionLimit });
    expect(quota.error).toBeNull(); expect(quota.data).toMatchObject({ status: "pending", moderation_source: "person" });
    for (const q of [unavailable.data!, quota.data!]) { await moderateZoomQuestion(room.code, q.id, false); await moderateZoomQuestion(room.code, q.id, false); }
    expect((await zoomHostPanel(room.code)).waiting).toEqual([]);
    // Hidden by a person or AI is never a recovery capability in this panel.
    denied(await SERVER.rpc("moderate_zoom_question", { p_user_hash: actor.hash, p_room_id: room.id,
      p_question_id: quota.data!.id, p_approve: true }), "question_not_moderatable");
  });

  it("caps the private waiting list at ten while counting the whole queue; anonymous readers see none of it", async () => {
    const actor = user(), room = await opened(actor);
    const seed = await SERVER.from("questions").insert(Array.from({ length: 12 }, (_, n) => ({ room_id: room.id, body: `waiting ${n}`, status: "pending" })));
    expect(seed.error).toBeNull(); asHost(actor);
    const panel = await zoomHostPanel(room.code); expect(panel.waitingCount).toBe(12); expect(panel.waiting).toHaveLength(10);
    const publicView = await SERVER.rpc("public_room_snapshot", { p_code: room.code }); expect(publicView.error).toBeNull();
    expect(JSON.stringify(publicView.data)).not.toContain("waiting 0");
  });

  it("keeps rooms atomically with stable codes/participant data, transfers AI spend, and deletes the hash/ticket", async () => {
    const actor = user(), room = await opened(actor), participant = await makeParticipant(room.id);
    const question = await SERVER.rpc("ask_question", { p_room_id: room.id, p_participant_id: participant,
      p_body: "Keep this question", p_request_id: randomUUID(), p_ai_allowance: FREE.aiQuestionLimit }); expect(question.error).toBeNull();
    const issued = await ticket(actor, room), target = await organization();
    expect(Date.parse(issued.row.expires_at) - Date.parse(issued.row.created_at)).toBe(3_600_000);
    expect(await previewZoomKeep(issued.secret)).toEqual({ roomCount: 1, openRoomCode: room.code, willCloseOpenRoom: false,
      rooms: [{ code: room.code, name: room.name, questionCount: 1 }] });
    request.cookieReads = 0;
    expect(await keepZoomRooms(issued.secret)).toEqual({ moved: 1, closedCode: null }); expect(request.cookieReads).toBe(0);
    await expect(keepZoomRooms(issued.secret)).rejects.toThrow(ZoomKeepUnavailable);
    const moved = await SERVER.from("rooms").select("id,code,workspace_id,status,request_id").eq("id", room.id).single();
    expect(moved.error).toBeNull(); expect(moved.data).toEqual({ id: room.id, code: room.code, workspace_id: target.id, status: "open", request_id: null });
    const source = await SERVER.from("workspaces").select("id").eq("zoom_user_hash", actor.hash); expect(source.data).toEqual([]);
    const tickets = await SERVER.from("zoom_keep_tickets").select("token_hash").eq("token_hash", issued.hash); expect(tickets.data).toEqual([]);
    const questionAfter = await SERVER.from("questions").select("body,participant_id").eq("id", question.data!.id).single();
    expect(questionAfter.data).toEqual({ body: "Keep this question", participant_id: participant });
    const usage = await SERVER.from("ai_moderation_usage").select("count").eq("workspace_id", target.id).eq("day", day()).single();
    expect(usage.error).toBeNull(); expect(usage.data?.count).toBe(1);
    asHost(actor);
    await expect(closeZoomRoom(room.code)).rejects.toThrow(ZoomResourceNotFound);
    const oldPrivateView = await SERVER.rpc("zoom_host_panel", { p_user_hash: actor.hash, p_code: room.code }); expect(oldPrivateView.data).toBeNull();
    const publicView = await SERVER.rpc("public_room_snapshot", { p_code: room.code }); expect(publicView.error).toBeNull(); expect(publicView.data).not.toBeNull();
    const staleRetry = await SERVER.rpc("start_zoom_room", { p_user_hash: actor.hash, p_user_day_hash: actor.dayHash,
      p_ip_day_hash: actor.ipHash, p_day: day(), p_code: newRoomCode(), p_local_time: "14:05", p_request_id: room.id });
    expect(staleRetry.error?.message).toBe("request_conflict");
  });

  it("closes only the incoming room when keeping into a full target; concurrent keeps cannot exceed Free", async () => {
    const a = user(), b = user(), ra = await opened(a), rb = await opened(b), ta = await ticket(a, ra), tb = await ticket(b, rb);
    const target = await organization();
    const results = await Promise.all([keepZoomRooms(ta.secret), keepZoomRooms(tb.secret)]);
    expect(results.filter(r => r.closedCode !== null)).toHaveLength(1);
    const open = await SERVER.from("rooms").select("id").eq("workspace_id", target.id).eq("status", "open");
    expect(open.error).toBeNull(); expect(open.data).toHaveLength(1);
    const c = user(), rc = await opened(c), tc = await ticket(c, rc);
    expect((await previewZoomKeep(tc.secret)).willCloseOpenRoom).toBe(true);
    expect(await keepZoomRooms(tc.secret)).toEqual({ moved: 1, closedCode: rc.code });
    const closed = await SERVER.from("rooms").select("status,closed_at,purge_after").eq("id", rc.id).single();
    expect(closed.data?.status).toBe("closed");
    expect(Date.parse(closed.data!.purge_after!) - Date.parse(closed.data!.closed_at!)).toBe(30 * 86_400_000);
  });

  it("requires a fresh review after the active organization changes, without consuming the ticket", async () => {
    const actor = user(), room = await opened(actor), issued = await ticket(actor, room);
    const first = await organization();
    expect((await previewZoomKeep(issued.secret)).rooms).toEqual([{ code: room.code, name: room.name, questionCount: 0 }]);
    const second = await organization();
    await expect(keepZoomRooms(issued.secret, first.id)).rejects.toThrow(ZoomKeepTargetChanged);
    const untouched = await SERVER.from("rooms").select("workspace_id,status").eq("id", room.id).single();
    expect(untouched.data).toEqual({ workspace_id: room.workspace_id, status: "open" });
    expect((await SERVER.from("zoom_keep_tickets").select("token_hash").eq("token_hash", issued.hash)).data).toHaveLength(1);
    expect(await keepZoomRooms(issued.secret, second.id)).toEqual({ moved: 1, closedCode: null });
    expect((await SERVER.from("rooms").select("workspace_id").eq("id", room.id).single()).data?.workspace_id).toBe(second.id);
  });

  it("requires a signed-in target administrator, refuses expired/forged tickets and rejects non-organization targets", async () => {
    const actor = user(), room = await opened(actor), issued = await ticket(actor, room);
    await expect(keepZoomRooms(issued.secret)).rejects.toThrow(ZoomKeepSignInRequired);
    const target = await organization(); request.caller!.orgRole = "org:moderator";
    await expect(keepZoomRooms(issued.secret)).rejects.toThrow(NotAllowed);
    request.caller!.orgRole = "org:admin";
    await expect(keepZoomRooms(mintZoomKeepTicket())).rejects.toThrow(ZoomKeepUnavailable);
    denied(await SERVER.rpc("keep_zoom_rooms", { p_ticket_hash: issued.hash, p_workspace_id: room.workspace_id, p_open_limit: 1 }), "workspace_not_found");
    const missingQuota = await SERVER.rpc("keep_zoom_rooms", { p_ticket_hash: issued.hash, p_workspace_id: target.id, p_open_limit: null as unknown as number });
    expect(missingQuota.error?.message).toBe("invalid_limit");
    const expire = await SERVER.from("zoom_keep_tickets").update({ created_at: new Date(Date.now() - 7_200_000).toISOString(),
      expires_at: new Date(Date.now() - 3_600_000).toISOString() }).eq("token_hash", issued.hash); expect(expire.error).toBeNull();
    denied(await SERVER.rpc("keep_zoom_rooms", { p_ticket_hash: issued.hash, p_workspace_id: target.id, p_open_limit: 1 }), "invalid_keep_ticket");
    await expect(keepZoomRooms(issued.secret)).rejects.toThrow(ZoomKeepUnavailable);
  });

  it("rotates outstanding tickets without extending a replayed ticket", async () => {
    const actor = user(), room = await opened(actor), first = await ticket(actor, room);
    const replay = await SERVER.rpc("issue_zoom_keep_ticket", { p_user_hash: actor.hash, p_room_id: room.id, p_ticket_hash: first.hash });
    expect(replay.error).toBeNull(); expect(replay.data).toEqual(first.row);
    const second = await ticket(actor, room), target = await organization();
    denied(await SERVER.rpc("keep_zoom_rooms", { p_ticket_hash: first.hash, p_workspace_id: target.id, p_open_limit: 1 }), "invalid_keep_ticket");
    expect(await keepZoomRooms(second.secret)).toEqual({ moved: 1, closedCode: null });
  });

  it("closes a room at 48 hours, deletes seven days after close, removes empty workspaces/stale counters, and repeats safely", async () => {
    const actor = user(), room = await opened(actor), target = await organization(), memberRoom = await makeRoom(target.id);
    // This deadline is evaluated by Postgres. Use its fixture timestamp, not
    // the runner's clock (measured ~5 seconds ahead on Windows, 2026-10-06).
    const databaseNow = Date.parse(room.opened_at!);
    const before = new Date(databaseNow - 48 * 3_600_000 + 60_000).toISOString();
    expect((await SERVER.from("rooms").update({ opened_at: before }).eq("id", room.id)).error).toBeNull();
    const notYet = await SERVER.rpc("expire_zoom_rooms", { p_workspace_id: room.workspace_id }); expect(notYet.data).toMatchObject({ closed: 0, deleted: 0 });
    const openedAt = new Date(databaseNow - 48 * 3_600_000 - 5000).toISOString();
    expect((await SERVER.from("rooms").update({ opened_at: openedAt }).eq("id", room.id)).error).toBeNull();
    const expire = await SERVER.rpc("expire_zoom_rooms", { p_workspace_id: room.workspace_id }); expect(expire.error).toBeNull(); expect(expire.data).toMatchObject({ closed: 1, deleted: 0 });
    const closed = await SERVER.from("rooms").select("closed_at,purge_after").eq("id", room.id).single();
    expect(closed.error).toBeNull(); expect(Date.parse(closed.data!.closed_at!)).toBe(Date.parse(openedAt) + 48 * 3_600_000);
    expect(Date.parse(closed.data!.purge_after!) - Date.parse(closed.data!.closed_at!)).toBe(7 * 86_400_000);
    const repeated = await SERVER.rpc("expire_zoom_rooms", { p_workspace_id: room.workspace_id }); expect(repeated.data).toMatchObject({ closed: 0, deleted: 0, workspaces: 0 });
    const oldClose = new Date(Date.now() - 8 * 86_400_000).toISOString();
    expect((await SERVER.from("rooms").update({ closed_at: oldClose, purge_after: new Date(Date.parse(oldClose) + 7 * 86_400_000).toISOString() }).eq("id", room.id)).error).toBeNull();
    const yesterday = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10); await ledger(1, user(), { day: yesterday });
    const purge = await SERVER.rpc("expire_zoom_rooms", { p_workspace_id: room.workspace_id }); expect(purge.error).toBeNull(); expect(purge.data).toMatchObject({ deleted: 1, workspaces: 1 });
    expect((await SERVER.from("workspaces").select("id").eq("id", room.workspace_id)).data).toEqual([]);
    expect((await SERVER.from("zoom_start_usage").select("request_id").in("request_id", [...usageIds]).lt("day", day())).data).toEqual([]);
    const untouched = await SERVER.from("rooms").select("status").eq("id", memberRoom.id).single(); expect(untouched.data?.status).toBe("open");
  });

  it("keeps a room open for 48 hours whatever its questions: an early test question does not close it", async () => {
    const actor = user(), room = await opened(actor);
    const databaseNow = Date.parse(room.opened_at!);
    const hoursAgo = (hours: number) => new Date(databaseNow - hours * 3_600_000).toISOString();
    // Opened 30 hours ago, with a test question asked 29 hours ago: still open.
    expect((await SERVER.from("rooms").update({ opened_at: hoursAgo(30) }).eq("id", room.id)).error).toBeNull();
    const asked = await SERVER.from("questions").insert({ room_id: room.id, body: "testing", status: "pending", created_at: hoursAgo(29) }).select("id").single();
    expect(asked.error).toBeNull();
    expect((await SERVER.rpc("expire_zoom_rooms", { p_workspace_id: room.workspace_id })).data).toMatchObject({ closed: 0 });
    // A question a minute ago does not hold it open past its 48th hour.
    expect((await SERVER.from("questions").update({ created_at: hoursAgo(0.02) }).eq("id", asked.data!.id)).error).toBeNull();
    const openedAt = new Date(databaseNow - 48 * 3_600_000 - 5000).toISOString();
    expect((await SERVER.from("rooms").update({ opened_at: openedAt }).eq("id", room.id)).error).toBeNull();
    expect((await SERVER.rpc("expire_zoom_rooms", { p_workspace_id: room.workspace_id })).data).toMatchObject({ closed: 1 });
    const closed = await SERVER.from("rooms").select("closed_at").eq("id", room.id).single();
    expect(Date.parse(closed.data!.closed_at!)).toBe(Date.parse(openedAt) + 48 * 3_600_000);
  });

  it("runs expiry inline even on a quota refusal, without asking to close an already expired room", async () => {
    const actor = user(), room = await opened(actor);
    expect((await SERVER.from("rooms").update({ opened_at: new Date(Date.now() - 49 * 3_600_000).toISOString() }).eq("id", room.id)).error).toBeNull();
    await ledger(9, actor);
    expect(await start(actor)).toMatchObject({ kind: "limited", limit: "user" });
    const closed = await SERVER.from("rooms").select("status").eq("id", room.id).single(); expect(closed.data?.status).toBe("closed");
    const fresh = user(), old = await opened(fresh);
    expect((await SERVER.from("rooms").update({ opened_at: new Date(Date.now() - 49 * 3_600_000).toISOString() }).eq("id", old.id)).error).toBeNull();
    expect((await opened(fresh)).id).not.toBe(old.id);
  });

  it("rejects invalid workspace ownership and duplicate Zoom hashes in database constraints", async () => {
    const actor = user(); await opened(actor);
    const duplicate = await SERVER.from("workspaces").insert({ kind: "zoom", zoom_user_hash: actor.hash }); expect(duplicate.error?.code).toBe("23505");
    const invalid: Database["public"]["Tables"]["workspaces"]["Insert"][] = [
      { kind: "zoom" }, { kind: "zoom", zoom_user_hash: fakeHash(), clerk_org_id: "org_forbidden" },
      { kind: "zoom", zoom_user_hash: "plaintext-user-id" },
      { kind: "organization", clerk_org_id: "org_forbidden", zoom_user_hash: fakeHash() },
    ];
    for (const row of invalid) {
      expect((await SERVER.from("workspaces").insert(row)).error?.code).toBe("23514");
    }
  });
  it("hands the host panel to another browser once: the redeemed cookie names the same host and a second use fails", async () => {
    const actor = user(), room = await opened(actor);
    asHost(actor); request.set = [];
    const { ticket: code } = await issueZoomHostHandoff();
    expect(await redeemZoomHostHandoff(code)).toEqual({ openRoomCode: room.code });
    const written = request.set.find(cookie => cookie.name === "askone_zoom_host");
    expect(readZoomHostCookie(written?.value, cookieKey)?.userHash).toBe(actor.hash);
    expect(await redeemZoomHostHandoff(code)).toBeNull();
    // Another Zoom user's code can never sign this browser in as the first user.
    const other = user(); await opened(other); asHost(other);
    const { ticket: otherCode } = await issueZoomHostHandoff();
    request.set = [];
    await redeemZoomHostHandoff(otherCode);
    expect(readZoomHostCookie(request.set[0]?.value, cookieKey)?.userHash).toBe(other.hash);
  });

  it("voids the previous host link on reissue, refuses an expired one and lets expiry and workspace deletion remove them", async () => {
    const actor = user(); await opened(actor); asHost(actor);
    const first = await issueZoomHostHandoff(), second = await issueZoomHostHandoff();
    expect(await redeemZoomHostHandoff(first.ticket)).toBeNull();
    const hash = hashZoomHandoffTicket(second.ticket)!;
    const past = new Date(Date.now() - 60_000).toISOString();
    expect((await SERVER.from("zoom_host_handoffs").update({ created_at: new Date(Date.now() - 120_000).toISOString(), expires_at: past }).eq("token_hash", hash)).error).toBeNull();
    expect(await redeemZoomHostHandoff(second.ticket)).toBeNull();
    expect((await SERVER.rpc("expire_zoom_rooms", {})).error).toBeNull();
    expect((await SERVER.from("zoom_host_handoffs").select("token_hash").eq("token_hash", hash)).data).toEqual([]);
    const third = await issueZoomHostHandoff();
    const [workspace] = (await SERVER.from("workspaces").select("id").eq("zoom_user_hash", actor.hash)).data!;
    expect((await SERVER.from("rooms").delete().eq("workspace_id", workspace.id)).error).toBeNull();
    expect((await SERVER.from("workspaces").delete().eq("id", workspace.id)).error).toBeNull();
    expect((await SERVER.from("zoom_host_handoffs").select("token_hash").eq("token_hash", hashZoomHandoffTicket(third.ticket)!)).data).toEqual([]);
  });

  it("refuses a host link for a Zoom user with no workspace, and a keep code presented as a host code", async () => {
    const stranger = user();
    denied(await SERVER.rpc("issue_zoom_host_handoff", { p_user_hash: stranger.hash, p_ticket_hash: fakeHash() }), "workspace_not_found");
    const actor = user(), room = await opened(actor), keep = await ticket(actor, room);
    expect(await redeemZoomHostHandoff(keep.secret)).toBeNull();
  });
  it("lets a Zoom host run surveys on their own room, and no other Zoom host or Clerk member through this path (L2)", async () => {
    const owner = user(), room = await opened(owner), other = user(); await opened(other);
    asHost(owner);
    const input = { ...newSurveyInput("choice"), question: "How familiar are you with OKRs?" } as SurveyInput;
    expect(await zoomCreateSurvey(room.code, input, randomUUID())).toEqual({ ok: true });
    const [survey] = await zoomHostSurveys(room.code);
    expect(survey).toMatchObject({ question: "How familiar are you with OKRs?", status: "draft" });
    expect(await zoomLaunchSurvey(room.code, survey.id)).toEqual({ ok: true });
    expect((await zoomHostSurveys(room.code))[0].status).toBe("live");
    // Another Zoom host holds a valid credential for a different workspace.
    asHost(other);
    expect(await zoomCloseSurvey(room.code, survey.id)).toHaveProperty("error");
    expect(await zoomCreateSurvey(room.code, input, randomUUID())).toHaveProperty("error");
    await expect(zoomHostSurveys(room.code)).rejects.toThrow();
    expect((await SERVER.from("surveys").select("status").eq("id", survey.id)).data?.[0].status).toBe("live");
    expect((await SERVER.from("surveys").select("id").eq("room_id", room.id)).data).toHaveLength(1);
    // No host cookie at all.
    request.cookie = "";
    expect(await zoomLaunchSurvey(room.code, survey.id)).toHaveProperty("error");
    asHost(owner);
    expect(await zoomCloseSurvey(room.code, survey.id)).toEqual({ ok: true });
  });

  it("lets the Zoom host hide a word-cloud word, because word clouds are not screened by the AI (L2)", async () => {
    const owner = user(), room = await opened(owner); asHost(owner);
    expect(await zoomCreateSurvey(room.code, { ...newSurveyInput("word_cloud"), question: "One word for this week" } as SurveyInput, randomUUID())).toEqual({ ok: true });
    const [cloud] = await zoomHostSurveys(room.code);
    expect(await zoomLaunchSurvey(room.code, cloud.id)).toEqual({ ok: true });
    const participant = await makeParticipant(room.id);
    expect((await SERVER.rpc("answer_word_cloud", { p_survey_id: cloud.id, p_participant_id: participant, p_text: "chaos" })).error).toBeNull();
    expect(await zoomHideSurveyText(room.code, cloud.id, participant)).toEqual({ ok: true });
    const rows = (await SERVER.from("survey_text_answers").select("status").eq("survey_id", cloud.id)).data!;
    expect(rows.map(row => row.status)).toEqual(["hidden"]);
  });
});
