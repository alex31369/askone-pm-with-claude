import "server-only";
import { demoRoomCode } from "./demo-config";
import {
  hasPermission,
  requireWorkspaceAccess,
  roleInWorkspace,
  type Caller,
  type Role,
  type WorkspaceRef,
} from "./authz";
import { db } from "./db";
import type { Tables } from "./database.types";
import { parseCursor, parseHistoryCursor, type FeedOptions, type MemberFeedView, type PublicFeedView } from "./feed";
import { dayLabel, elapsedLabel } from "./format";
import { MAX_PREPARED_ROOMS } from "./limits";
import { listSurveys } from "./member-surveys";
import { roomReportForRoom } from "./member-room-report";
import type { RoomReport } from "./room-report";
import { toPublicSurvey, type PublicSurvey, type Survey } from "./surveys";
import type { Entitlements } from "./plan";
import { currentCaller, currentEntitlements } from "./session";
import { visitorTokenHash } from "./visitor";

/* ═══════════════════════════════════════════════════════════════════════════
   The data seam. The screens know these types and these functions, and nothing
   else about where data comes from.

   `resolveRoom` is the `resolve<Thing>(publicId)` of the authorization model: a room
   and its owning workspace, from the URL. Every member-side read goes through
   `requireWorkspaceAccess`. No route in the app reads a Clerk claim.
   ═══════════════════════════════════════════════════════════════════════════ */

/** A question's status.
 *
 *  - `pending` — asked in a moderated room, waiting for a moderator. Visible to
 *    the moderators of the owning workspace and to its asker on their Live
 *    view. No other participant may see it.
 *  - `approved` — on the queue.
 *  - `answered` — dealt with; out of the ranking, keeps its place in the room.
 *  - `hidden` — rejected, or taken down with a ban. Human-hidden rows reach no
 *    screen; an AI rejection reaches only its asker and the recovery queue. */
export type QuestionStatus = "pending" | "approved" | "hidden" | "answered";
export type RoomStatus = "prepared" | "open" | "closed";
export type ModerationMode = "none" | "manual" | "ai";

export type Question = {
  id: string;
  /** Plain text, ≤ 300 characters. Rendered as text, never as markup. */
  text: string;
  /** The host's optional plain-text answer, visible wherever this question is. */
  answer: string | null;
  /** When the current written answer was saved; null again after it is cleared. */
  answeredAt: string | null;
  votes: number;
  status: QuestionStatus;
  moderationSource?: "person" | "ai";
  pinned: boolean;
  /** The asker's display name, if they set one. Never an identity. */
  byName: string | null;
  /** This visitor asked it. */
  mine: boolean;
  /** This visitor has already upvoted it. */
  voted: boolean;
  /** When it was asked — what the "Recent" tab orders by. */
  createdAt: string;
  /** The asker's participant row, so a moderator can ban them. Member-side
   *  only: the public view leaves it null rather than handing every phone in
   *  the room a handle on everyone else. */
  participantId: string | null;
};

export type Room = {
  /** The internal id. Member controls act on it; it is never a public id. */
  id: string;
  /** The unguessable public id in the URL. */
  code: string;
  name: string;
  /** An optional, multi-line note an admin sets on the prepared console
   *  — null until one is written. Host-only for now: nothing
   *  asked for it on the participant or projector screens yet. */
  description: string | null;
  status: RoomStatus;
  /** Participants active in the last five minutes, and the admission cap. */
  here: number;
  /** Null until the first opening stamps the admission allowance. */
  cap: number | null;
  questionCount: number;
  /** Questions waiting for a moderator. */
  waiting: number;
  /** Questions already dealt with, shown in their own member-console view. */
  answered: number;
  moderation?: ModerationMode;
  /** New questions are held for a moderator. A host can change this rule;
   * disabling it confirms and atomically approves the current pending set. */
  moderated: boolean;
  /** How long the room has been open; a prepared room has no elapsed time. */
  openFor: string | null;
  createdAt: string;
  openedAt: string | null;
  /** An informational start instant and its host-selected IANA time zone. */
  startsAt: string | null;
  startsTz: string | null;
  closedOn: string | null;
  closedAt: string | null;
  /** Organization retention is planned; no organization purge job runs yet. */
  purgeNote: string | null;
  joinedTotal: number | null;
};

/** What one visitor sees of a room. */
/** The projector's read: a room and the questions the whole hall may see. No
 *  visitor, so no name and nothing waiting — neither means anything on a wall. */
export type PublicRoom = Pick<Room, "code" | "name" | "status" | "here" | "cap" | "questionCount" | "moderated" | "openFor" | "closedOn" | "startsAt" | "startsTz"> & { logoKey?: string | null };

export type ProjectorView = {
  room: PublicRoom;
  questions: Question[];
  /** Compatibility projection of the legacy singular snapshot key. */
  survey: PublicSurvey | null;
  /** Every live survey, or the existing latest-public-close fallback. */
  surveys: PublicSurvey[];
};

export type RoomView = {
  room: PublicRoom;
  /** Compatibility projection of the legacy singular snapshot key. */
  survey: PublicSurvey | null;
  /** Every live survey, or the existing latest-public-close fallback. */
  surveys: PublicSurvey[];
  nextCursor: string | null;
  questions: Question[];
  /** Public answered-history count, computed before the current page limit. */
  answeredCount: number;
  /** Their display name, or null while they are a guest. */
  visitorName: string | null;
  /** They have been banned from this workspace's rooms: the queue is not
   *  theirs to read and nothing on it is theirs to act on. */
  banned: boolean;
  /** Active database expiry for the participant-facing temporary-ban copy. */
  banExpiresAt: string | null;
  /** Active workspace-wide expiry for this visitor's display-name control. */
  nameBlockedUntil: string | null;
  /** Their own question is waiting for a moderator. */
  waitingOnModeration: number;
};

/** The member's own view of one room — no visitor, no votes of their own, and
 *  it works whether the room is open or closed. */
export type HostRoomView = {
  room: Room;
  surveys: Survey[];
  report: RoomReport | null;
  nextCursor: string | null;
  questions: Question[];
  aiRejectedQuestions: Question[];
  aiRejectedCount: number;
  aiModerationPaused: boolean;
  /** The close email's receipt, read only for an administrator's closed console. */
  closeReceipt: { status: string; recipient_hash: string } | null;
  /** Described from the workspace that owns *this room* — not from whichever
   *  one the caller has active, which may be a different one entirely. It
   *  carries what this caller may do here: an admin closes and reopens, a
   *  moderator only moderates. */
  workspace: WorkspaceView;
};

export type WorkspaceView = {
  /** The organization's name is read from Clerk at render time by
   *  `<OrganizationSwitcher />`, so this is only the bar's label. */
  label: string;
  plan: string;
  /** How many rooms this workspace may have open at once, and how many it has.
   *  The screen uses them to explain the limit; the database enforces it. */
  openRoomLimit: number;
  participantCap: number;
  /** **Screens must not branch on it.** A role is one step removed from what a
   *  screen actually needs: the mapping from role to capability belongs in
   *  `authz.ts`, in one place, so a component asking "is this an admin?" is a
   *  component that will disagree with the server the day a permission moves.
   *  Ask what the caller may *do* — the two fields below. */
  role: Role;
  /** What this caller may do here, resolved from permissions rather than from
   *  the role that happens to grant them (routes check
   *  permissions, never roles). */
  canManage: boolean;
  canTokens: boolean;
  /** `billing:manage`: the Invoices page in the organization profile. */
  canBilling: boolean;
  canModerate: boolean;
  canSurvey: boolean;
  /** `participant:ban` is its own permission, not a shade of moderating. The
   *  two coincide in today's roles, which is exactly how a screen gets away
   *  with asking the wrong question until the day they part (`2026-09-16`). */
  canBan: boolean;
};

type RoomRow = Pick<Tables<"rooms">,
  "id" | "code" | "name" | "description" | "status" | "moderated" | "moderation" | "ai_question_allowance" | "participant_cap" |
  "opened_at" | "closed_at" | "purge_after" | "workspace_id" |
  "created_at" | "starts_at" | "starts_tz"
>;

type Stats = {
  here_now: number | null;
  joined_total: number | null;
  question_count: number | null;
  waiting_count: number | null;
  answered_count: number | null;
};

const ROOM_COLUMNS =
  "id, code, name, description, status, participant_cap, moderated, moderation, ai_question_allowance, opened_at, closed_at, purge_after, workspace_id, created_at, starts_at, starts_tz";

const WORKSPACE_COLUMNS = "id, kind, clerk_org_id";

/* ── workspaces ─────────────────────────────────────────────────────────── */

/** The workspace the caller is acting in: their active organization's, created
 *  on first sight. This is the only place in the app that writes a Clerk id
 *  into the database.
 *
 *  Null when the session has no organization. Under Clerk's *Membership
 *  required* mode that is barely reachable — a session that has not chosen one
 *  is *pending*, which `auth()` already treats as signed out — but it is a
 *  configuration a person can change, so it returns null rather than inventing
 *  a workspace nobody is a member of.
 *
 *  Note what this is *not*: it never decides who owns a room. A room is
 *  resolved from its code, and membership is checked against the workspace that
 *  owns *it* — the active organization is where the caller is standing, not
 *  what they are looking at. */
export async function callerWorkspace(caller: Caller): Promise<WorkspaceRef | null> {
  if (!caller.orgId) return null;
  const orgId = caller.orgId;

  const existing = await db()
    .from("workspaces")
    .select(WORKSPACE_COLUMNS)
    .eq("clerk_org_id", orgId)
    .maybeSingle();

  if (existing.data) return existing.data;

  const created = await db()
    .from("workspaces")
    .insert({ kind: "organization", clerk_org_id: orgId })
    .select(WORKSPACE_COLUMNS)
    .single();

  if (created.data) return created.data;

  // Two first requests at once: the unique index decided, so read the winner.
  const raced = await db()
    .from("workspaces")
    .select(WORKSPACE_COLUMNS)
    .eq("clerk_org_id", orgId)
    .single();
  if (raced.data) return raced.data;

  throw created.error ?? raced.error ?? new Error("workspace_unavailable");
}

/** The signed-in caller, the workspace they are acting in, and what their plan
 *  allows. Null when nobody is signed in — `proxy.ts` keeps unauthenticated
 *  requests off member routes, and this is the server-side half that never
 *  trusts that. */
export async function currentWorkspace(): Promise<{
  caller: Caller;
  workspace: WorkspaceRef;
  entitlements: Entitlements;
  view: WorkspaceView;
} | null> {
  const caller = await currentCaller();
  if (!caller) return null;

  const workspace = await callerWorkspace(caller);
  if (!workspace) return null;

  const role = roleInWorkspace(workspace, caller);
  // An organization member whose Clerk role maps to nothing is not a member of
  // this workspace as far as the product is concerned.
  if (!role) return null;

  const entitlements = await currentEntitlements();

  return {
    caller,
    workspace,
    entitlements,
    view: workspaceView(workspace, caller, entitlements, role),
  };
}

/* ── the workspace's rooms ──────────────────────────────────────────────── */

/** Every room the workspace owns, grouped by its actual lifecycle state.
 *
 *  A moderator sees exactly this list and no other workspace's — `room:read`
 *  is the permission, and the query is scoped to the workspace it was checked
 *  against. */
export async function listRooms(after: string | null = null): Promise<{
  nextCursor: string | null;
  open: Room[];
  prepared: Room[];
  closed: Room[];
  closedCount: number;
  workspace: WorkspaceView;
} | null> {
  const current = await currentWorkspace();
  if (!current) return null;

  requireWorkspaceAccess(current.workspace, current.caller, "room:read");

  const openQuery = db().from("rooms").select(ROOM_COLUMNS)
    .eq("workspace_id", current.workspace.id).eq("status", "open")
    .order("opened_at", { ascending: false }).order("id", { ascending: false }).limit(10);
  const preparedQuery = db().from("rooms").select(ROOM_COLUMNS)
    .eq("workspace_id", current.workspace.id).eq("status", "prepared")
    .order("starts_at", { ascending: true, nullsFirst: false })
    .order("created_at", { ascending: false }).order("id", { ascending: false }).limit(MAX_PREPARED_ROOMS);
  let closedQuery = db().from("rooms").select(ROOM_COLUMNS)
    .eq("workspace_id", current.workspace.id).eq("status", "closed")
    .order("closed_at", { ascending: false }).order("id", { ascending: false }).limit(51);
  const cursor = parseHistoryCursor(after);
  if (cursor) closedQuery = closedQuery.or(`closed_at.lt.${cursor.closedAt},and(closed_at.eq.${cursor.closedAt},id.lt.${cursor.id})`);
  const closedCountQuery = db().from("rooms").select("id", { count: "exact", head: true })
    .eq("workspace_id", current.workspace.id).eq("status", "closed");
  const [opened, upcoming, history, closedTotal] = await Promise.all([openQuery, preparedQuery, closedQuery, closedCountQuery]);
  if (opened.error) throw opened.error;
  if (upcoming.error) throw upcoming.error;
  if (history.error) throw history.error;
  if (closedTotal.error) throw closedTotal.error;
  const historyRows = history.data ?? [];
  const nextCursor = historyRows.length > 50 ? JSON.stringify({ closedAt: historyRows[49].closed_at, id: historyRows[49].id }) : null;
  const rows = [...(opened.data ?? []), ...(upcoming.data ?? []), ...historyRows.slice(0, 50)] as RoomRow[];
  const stats = await statsFor(rows.filter((r) => r.status !== "prepared").map((r) => r.id));
  const now = new Date();

  const open = rows.filter((r) => r.status === "open").map((r) => toRoom(r, stats.get(r.id), now));
  const prepared = rows.filter((r) => r.status === "prepared").map((r) => toRoom(r, undefined, now));
  const closed = rows
    .filter((r) => r.status === "closed")
    .map((r) => toRoom(r, stats.get(r.id), now));

  return { open, prepared, closed, closedCount: closedTotal.count ?? 0, nextCursor, workspace: current.view };
}

/* ── the public room page ───────────────────────────────────────────────── */

/** A room and its owning workspace, from the code in the URL, in any lifecycle state.
 *
 *  Closing a room stops *participation*, not the link: the questions stay
 *  readable and the host can reopen (revised `2026-08-27`).
 *  A code that belongs to no room still 404s, so guessing tells you nothing. */
export async function resolveRoom(
  code: string,
): Promise<{ room: RoomRow; workspace: WorkspaceRef } | null> {
  const { data, error } = await db()
    .from("rooms")
    .select(ROOM_WITH_WORKSPACE)
    .eq("code", code.toUpperCase())
    .maybeSingle();

  if (error) throw error;
  if (!data) return null;

  return withWorkspace(data as unknown as RoomWithWorkspace);
}

/** The same room, by id, in any lifecycle state — for a member acting on their own
 *  workspace's room. Never reachable from a public URL. */
export async function resolveRoomById(
  id: string,
): Promise<{ room: RoomRow; workspace: WorkspaceRef } | null> {
  const { data, error } = await db().from("rooms").select(ROOM_WITH_WORKSPACE).eq("id", id).maybeSingle();
  if (error) throw error;
  if (!data) return null;

  return withWorkspace(data as unknown as RoomWithWorkspace);
}

/* The room and its owning workspace in one request. They were two sequential
   reads, and every member page and Server Action starts here, so the second
   one was a full database round trip on the critical path of each of them —
   measured at 0.2–0.4s a call from production's functions (`2026-09-25`).
   The embed names its foreign key: PostgREST will not guess. */
const ROOM_WITH_WORKSPACE = `${ROOM_COLUMNS}, workspace:workspaces!rooms_workspace_id_fkey(${WORKSPACE_COLUMNS})`;
type RoomWithWorkspace = RoomRow & { workspace: WorkspaceRef | null };

function withWorkspace({ workspace, ...room }: RoomWithWorkspace) {
  // `workspace_id` is not null and cascades, so a room without one is a broken
  // database, not a not-found; the old separate read threw here too.
  if (!workspace) throw new Error(`Room ${room.id} has no workspace.`);
  return { room: room as RoomRow, workspace };
}

/** What this visitor sees of the room behind a code.
 *
 *  Live contains approved questions and this visitor's own pending rows;
 *  Answered contains public answered history. Neither view can return another
 *  visitor's pending row. */
export async function roomView(code: string, options: FeedOptions = { sort: "top", cursor: null }, view: PublicFeedView = "audience"): Promise<RoomView | null> {
  return publicSnapshot(code, await visitorTokenHash(), options, 50, view);
}

/** What the wall shows. Deliberately **not** `roomView`.
 *
 *  `roomView` reads the participant cookie, because a person on their own phone
 *  is shown their own waiting question — that is the role table, and it is right
 *  there: they need to know it arrived. The projector is not a phone. It is the
 *  screen at the front of the hall, and the browser driving it may well hold a
 *  participant cookie, because the host joined their own room from it to check
 *  something. When it did, the host's own pending question appeared on the
 *  wall: moderation defeated by the person it was protecting.
 *
 *  So this passes no visitor at all and the query falls to
 *  `.in("status", PUBLIC_STATUSES)` — approved and answered, nothing else, for
 *  everybody. The projector shows what the room has agreed to show.
 *  (`2026-09-04`.) */
export async function projectorView(code: string): Promise<ProjectorView | null> {
  const snapshot = await publicSnapshot(code, null, { sort: "top", cursor: null }, 8);
  return snapshot ? { room: snapshot.room,
    questions: snapshot.surveys.length > 0 ? snapshot.questions.slice(0, 5) : snapshot.questions,
    survey: snapshot.survey, surveys: snapshot.surveys } : null;
}

/** One room, for a member of the workspace that owns it. Resolve the room from
 *  the code, find the workspace, then check membership of *that* workspace — a
 *  room belonging to someone else is a 404, exactly like a code that is not a
 *  room.
 *
 *  A moderator gets here too: `room:read` is what the screen needs, and the
 *  controls it renders are gated separately on `room:manage`. */
export async function hostRoomView(code: string, options: FeedOptions = { sort: "top", cursor: null }, view: MemberFeedView = "moderate"): Promise<HostRoomView | null> {
  const resolved = await resolveRoom(code);
  if (!resolved) return null;

  const caller = await currentCaller();
  if (!caller) return null;

  const role = roleInWorkspace(resolved.workspace, caller);
  if (!role || !hasPermission(resolved.workspace, caller, "room:read")) return null;
  if (view === "answered" && !hasPermission(resolved.workspace, caller, "question:moderate")) return null;

  const { room } = resolved;
  const prepared = roomStatus(room.status) === "prepared";
  const closed = room.status === "closed";
  const canSurvey = hasPermission(resolved.workspace, caller, "survey:manage");
  // The ordinary member feed retains its existing room:read scope, including
  // participant IDs used by independently authorized participant:ban controls.
  // Only the explicit audience view narrows that data before pagination.
  const moderate = view !== "audience";
  const canModerate = hasPermission(resolved.workspace, caller, "question:moderate");
  // Everything below depends only on the resolved room and the caller, so it
  // is one parallel batch: each read is a database round trip, and a console
  // that waited for them in turn waited for all of them (`2026-09-25`).
  const [questions, stats, entitlements, aggregates, rejected, usage, closeReceipt] = await Promise.all([
    // A prepared room has never admitted an audience; the member console needs
    // only its settings. Opened rooms still read their current feed and counts.
    // Audience mode is still a member read, with public visibility applied in
    // SQL before pagination. No visitor identity or participant cookie is read.
    prepared ? Promise.resolve({ questions: [], nextCursor: null }) : questionsIn(room.id, null, moderate, options, 50, view),
    prepared ? Promise.resolve(new Map<string, Stats>()) : statsFor([room.id]),
    currentEntitlements(),
    // A closed console needs one shared report/survey snapshot. Open/prepared
    // consoles need only management data and retain survey:manage authorization.
    closed
      ? roomReportForRoom(resolved, caller).then(report => ({ report, surveys: canSurvey ? report.surveys : [] }))
      : (canSurvey ? listSurveys(resolved, caller) : Promise.resolve([])).then(surveys => ({ report: null, surveys })),
    !prepared && canModerate ? aiRejectedIn(room.id) : Promise.resolve({ questions: [], count: 0 }),
    room.moderation === "ai"
      ? db().from("ai_moderation_usage").select("count").eq("workspace_id", resolved.workspace.id)
        .eq("day", new Date().toISOString().slice(0, 10)).maybeSingle()
      : Promise.resolve(null),
    // The close-email receipt only an administrator's closed console shows.
    closed && hasPermission(resolved.workspace, caller, "room:manage") && room.closed_at
      ? db().from("close_emails").select("status,recipient_hash").eq("room_id", room.id).eq("closed_at", room.closed_at)
        .order("closed_at", { ascending: false }).limit(1).maybeSingle()
      : Promise.resolve(null),
  ]);
  if (usage?.error) throw usage.error;

  return {
    closeReceipt: closeReceipt?.data ?? null,
    room: toRoom(room, stats.get(room.id), new Date()),
    ...questions,
    ...aggregates,
    aiRejectedQuestions: rejected.questions,
    aiRejectedCount: rejected.count,
    aiModerationPaused: room.moderation === "ai" && room.ai_question_allowance !== null
      && (usage?.data?.count ?? 0) >= room.ai_question_allowance,
    workspace: workspaceView(resolved.workspace, caller, entitlements, role),
  };
}

function workspaceView(
  workspace: WorkspaceRef,
  caller: Caller,
  entitlements: Entitlements,
  role: Role,
): WorkspaceView {
  return {
    label: "Organization",
    plan: entitlements.planName,
    openRoomLimit: entitlements.openRoomLimit,
    participantCap: entitlements.participantCap,
    role,
    canManage: hasPermission(workspace, caller, "room:manage"),
    canTokens: hasPermission(workspace, caller, "token:manage"),
    canBilling: hasPermission(workspace, caller, "billing:manage"),
    canModerate: hasPermission(workspace, caller, "question:moderate"),
    canSurvey: hasPermission(workspace, caller, "survey:manage"),
    canBan: hasPermission(workspace, caller, "participant:ban"),
  };
}

/* ── plumbing ───────────────────────────────────────────────────────────── */

type FeedRow = {
  id: string; body: string; status: QuestionStatus; pinned: boolean; vote_count: number;
  moderation_source: "person" | "ai";
  answer_body: string | null; answered_at: string | null;
  created_at: string; display_name: string | null; mine: boolean | null; voted: boolean;
  participant_id: string | null; cursor: Record<string, unknown>;
};

async function questionsIn(roomId: string, participantId: string | null, moderator: boolean,
  options: FeedOptions, limit = 50, view: MemberFeedView = moderator ? "moderate" : "audience"): Promise<{ questions: Question[]; nextCursor: string | null }> {
  const questionView = view === "moderate" ? "queue" : view === "answered" ? "answered" : "active";
  const { data, error } = await db().rpc("question_feed", {
    // Member views have no anonymous participant to supply. The explicit
    // active selector therefore returns approved rows only.
    p_room_id: roomId, p_participant_id: participantId ?? undefined,
    p_moderator: moderator, p_sort: options.sort,
    p_after: parseCursor(options.cursor) ?? undefined, p_limit: limit, p_view: questionView,
  });
  if (error) throw error;
  return pageFrom((data ?? []) as unknown as FeedRow[], limit, moderator, view);
}
function pageFrom(rows: FeedRow[], limit: number, moderator: boolean, view: MemberFeedView = moderator ? "moderate" : "audience") {
  const page = rows.slice(0, limit);
  return {
    nextCursor: rows.length > limit ? JSON.stringify({ ...page[page.length - 1].cursor, view }) : null,
    questions: page.map(row => ({
      id: row.id, text: row.body, votes: row.vote_count, status: row.status,
      moderationSource: (row.moderation_source === "ai" ? "ai" : "person") as Question["moderationSource"],
      answer: row.answer_body, answeredAt: row.answered_at,
      pinned: row.pinned, byName: row.display_name, mine: row.mine === true,
      voted: row.voted, createdAt: row.created_at,
      participantId: moderator ? row.participant_id : null,
    })),
  };
}

async function aiRejectedIn(roomId: string): Promise<{ questions: Question[]; count: number }> {
  // Count first and read the list only when there is one. Reading both side by
  // side was tried (`2026-09-25`) and reverted: it saved a round trip only in
  // AI rooms that had rejections, and put an extra read — one more thing that
  // can fail and take the console down — on every other console render.
  const total = await db().from("questions").select("id", { count: "exact", head: true }).eq("room_id", roomId)
    .eq("status", "hidden").eq("moderation_source", "ai");
  if (total.error) throw total.error;
  const count = total.count ?? 0;
  if (count === 0) return { questions: [], count };
  const feed = await db().rpc("question_feed", {
    p_room_id: roomId, p_moderator: true, p_sort: "recent", p_limit: 50, p_view: "ai_rejected",
  });
  if (feed.error) throw feed.error;
  return { questions: pageFrom((feed.data ?? []) as unknown as FeedRow[], 50, true).questions, count };
}

type PublicSnapshot = {
  room: Omit<PublicRoom, "status" | "openFor" | "closedOn" | "startsAt" | "startsTz"> & {
    status: string;
    opened_at: string | null;
    closed_at: string | null;
    starts_at: string | null;
    starts_tz: string | null;
  };
  questions: FeedRow[]; visitorName: string | null; banned: boolean; bannedUntil: string | null; nameBlockedUntil: string | null;
  waitingOnModeration: number;
  answeredCount?: number;
  survey: unknown;
  surveys?: unknown;
};
async function publicSnapshot(code: string, hash: string | null, options: FeedOptions, limit: number, view?: PublicFeedView): Promise<RoomView | null> {
  const demo = demoRoomCode();
  /* The demo room's lazy reset runs beside the read, not before it. It is a
     no-op on all but one render in six hours, and awaiting it first put a whole
     database round trip in front of every render and every five-second poll of
     the shop window (`2026-09-25`). The read is a consistent snapshot either
     way — `public_room_snapshot` is `STABLE`, and PostgreSQL runs every
     statement of a STABLE function on the calling query's snapshot, so it
     cannot see half a reset — and on the one render that races a due reset it
     shows the room as it was; the next poll shows it reset. */
  const reset = demo && code.toUpperCase() === demo
    ? db().rpc("reset_demo_room", { p_code: code, p_demo_code: demo })
    : null;
  const [{ data, error }, resetResult] = await Promise.all([db().rpc("public_room_snapshot", {
    p_code: code, p_token_hash: hash ?? undefined, p_sort: options.sort,
    p_after: parseCursor(options.cursor) ?? undefined, p_limit: limit,
    ...(view ? { p_view: view === "audience" ? "active" : view } : {}),
  }), reset]);
  if (resetResult?.error) throw resetResult.error;
  if (error) throw error;
  if (!data) return null;
  const value = data as unknown as PublicSnapshot;
  const r = value.room;
  const status = roomStatus(r.status);
  const prepared = status === "prepared";
  const blocked = prepared || value.banned;
  const survey = blocked ? null : toPublicSurvey(value.survey);
  const surveys = blocked || !Array.isArray(value.surveys)
    ? []
    : value.surveys.map(toPublicSurvey).filter((item): item is PublicSurvey => item !== null);
  return {
    room: { code: r.code, name: r.name, status, here: prepared ? 0 : r.here, cap: prepared ? null : r.cap,
      questionCount: prepared ? 0 : r.questionCount, moderated: r.moderated,
      openFor: prepared ? null : status === "closed" ? "-" : r.opened_at === null ? null : elapsedLabel(r.opened_at, new Date()),
      closedOn: !prepared && r.closed_at ? dayLabel(r.closed_at) : null,
      startsAt: r.starts_at, startsTz: r.starts_tz, logoKey: typeof r.logoKey === "string" && /^[0-9a-f-]{36}$/.test(r.logoKey) ? r.logoKey : null },
    // Prepared rooms have never admitted anyone. Keep that public contract here
    // as well as in SQL; opened rooms intentionally retain their visitor state.
    ...pageFrom(prepared ? [] : value.questions, limit, false, view ?? "audience"),
    answeredCount: prepared ? 0 : value.answeredCount ?? 0,
    visitorName: prepared ? null : value.visitorName,
    banned: prepared ? false : value.banned,
    banExpiresAt: prepared || !value.banned ? null : value.bannedUntil,
    nameBlockedUntil: prepared || typeof value.nameBlockedUntil !== "string" ? null : value.nameBlockedUntil,
    waitingOnModeration: prepared ? 0 : value.waitingOnModeration,
    survey,
    surveys,
  };
}

/** Explicit allowlist: host notes and internal IDs never enter public props. */
export function publicRoom(room: Room): PublicRoom {
  const status = roomStatus(room.status);
  const prepared = status === "prepared";
  return {
    code: room.code, name: room.name, status, here: prepared ? 0 : room.here,
    cap: prepared ? null : room.cap, questionCount: prepared ? 0 : room.questionCount, moderated: room.moderated,
    openFor: prepared ? null : room.openFor, closedOn: prepared ? null : room.closedOn,
    startsAt: room.startsAt, startsTz: room.startsTz,
  };
}

async function statsFor(roomIds: string[]): Promise<Map<string, Stats>> {
  if (roomIds.length === 0) return new Map();
  const { data, error } = await db()
    .from("room_stats")
    .select("room_id, here_now, joined_total, question_count, waiting_count, answered_count")
    .in("room_id", roomIds);
  if (error) throw error;

  const map = new Map<string, Stats>();
  for (const row of data ?? []) {
    if (row.room_id) map.set(row.room_id, row);
  }
  return map;
}

function toRoom(row: RoomRow, stats: Stats | undefined, now: Date): Room {
  const status = roomStatus(row.status);
  const prepared = status === "prepared";
  const closed = status === "closed";
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    description: row.description,
    status,
    here: stats?.here_now ?? 0,
    // The schema retains a placeholder cap while prepared. Only opening stamps
    // the actual allowance, so an unopened room must not advertise that number.
    cap: prepared ? null : row.participant_cap,
    questionCount: stats?.question_count ?? 0,
    waiting: stats?.waiting_count ?? 0,
    answered: stats?.answered_count ?? 0,
    moderation: moderationMode(row.moderation),
    moderated: row.moderated,
    openFor: prepared ? null : closed ? "—" : row.opened_at === null ? null : elapsedLabel(row.opened_at, now),
    createdAt: row.created_at,
    openedAt: row.opened_at,
    startsAt: row.starts_at,
    startsTz: row.starts_tz,
    closedOn: row.closed_at ? dayLabel(row.closed_at) : null,
    closedAt: row.closed_at,
    purgeNote: null,
    joinedTotal: stats?.joined_total ?? 0,
  };
}

function moderationMode(value: unknown): ModerationMode {
  if (value === "none" || value === "manual" || value === "ai") return value;
  throw new Error("invalid_moderation_mode");
}

function roomStatus(status: unknown): RoomStatus {
  if (status === "prepared" || status === "open" || status === "closed") return status;
  throw new Error("invalid_room_status");
}
