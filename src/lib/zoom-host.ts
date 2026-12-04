import "server-only";
import { cookies, headers } from "next/headers";
import { z } from "zod";
import { db } from "./db";
import { env } from "./env";
import { assertSameOrigin } from "./request";
import { newRoomCode } from "./room-code";
import { roomCode as roomCodeSchema } from "./validation";
import { hashMeetSignIn, hashZoomHandoffTicket, hashZoomKeepTicket, hashZoomStartActor, hashZoomUser, mintZoomKeepTicket, readZoomHostCookie, signZoomHostCookie } from "./zoom-host-crypto";
import { hostCookie, isRetainedZoomRoom, MEET_HOST_COOKIE, MEET_UID_PREFIX, ZOOM_HOST_COOKIE, ZOOM_HOST_SURFACE_HEADER, ZOOM_TEST_HOST_UID,
  ZOOM_WAITING_PAGE_SIZE, ZOOM_OPEN_MAX_SECONDS, zoomHostCookieOptions, type HostVendor } from "./zoom-policy";
import { meetHostEnabled } from "./google-sign-in";
import { googleSlidesEnabled } from "./google-slides-auth";
import { zoomStartIp } from "./zoom-start-ip";
import { MAX_DISPLAY_NAME, MAX_QUESTION, MAX_SURVEYS_PER_ROOM } from "./limits";
import { rateLimit } from "./rate-limit";
import { memberSurvey, type Survey } from "./surveys";

export class ZoomHostRequired extends Error {}
export class ZoomResourceNotFound extends Error {}
export class ZoomStartIpUnavailable extends Error {}

const roomIdentity = z.object({ id: z.uuid(), code: roomCodeSchema, name: z.string(), status: z.enum(["open", "closed"]) });
const summarySchema = roomIdentity.extend({ questionCount: z.number().int().nonnegative() });
const rpcStartSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("started"), room: roomIdentity }),
  z.object({ kind: z.literal("confirmation"), room: summarySchema.omit({ status: true }) }),
  z.object({ kind: z.literal("limited"), limit: z.enum(["user", "ip", "global"]), retryAfter: z.number().int().positive() }),
]);
const startInputSchema = z.object({ requestId: z.uuid(), localTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
  confirmRoomId: z.uuid().optional() }).strict();
export type ZoomStartInput = z.infer<typeof startInputSchema>;
export type ZoomStartResult = z.infer<typeof rpcStartSchema>;
export type ZoomRoomSummary = z.infer<typeof summarySchema>;
const panelSchema = z.object({ room: summarySchema, waitingCount: z.number().int().nonnegative(),
  waiting: z.array(z.object({ id: z.uuid(), text: z.string().max(MAX_QUESTION),
    byName: z.string().max(MAX_DISPLAY_NAME).nullable() })).max(ZOOM_WAITING_PAGE_SIZE) });
export type ZoomHostPanel = z.infer<typeof panelSchema>;

/** Internal server credential. No caller, token, Zoom uid, profile or meeting
 * identifier is part of the client DTOs above. A credential can exist before
 * its first workspace: authenticating a Home load creates no database row. */
export type ZoomHost = { userHash: string; workspaceId: string | null };
export type ZoomHostRoom = ZoomHost & { room: z.infer<typeof roomIdentity> };

/** Which host surface this request is on: proxy sets it from the path, and a
 *  browser cannot choose it. Null everywhere else. */
export async function hostSurface(): Promise<HostVendor | null> {
  const surface = (await headers()).get(ZOOM_HOST_SURFACE_HEADER);
  return surface === "zoom" || surface === "meet" ? surface : null;
}

/** Real host credentials are honoured while a provider can issue them: Zoom,
 * Meet sign-in, or Slides callbacks. Meet/Slides `/h` links both issue the
 * Zoom-path cookie for the same hash on the ordinary-browser host panel. */
function realHostsEnabled(): boolean {
  return !!process.env.ZOOM_CLIENT_SECRET || meetHostEnabled() || googleSlidesEnabled();
}

export async function currentZoomHost(): Promise<ZoomHost | null> {
  const surface = await hostSurface();
  if (surface === "meet") {
    if (!meetHostEnabled()) return null;
    const credential = readZoomHostCookie((await cookies()).get(MEET_HOST_COOKIE)?.value, env().PARTICIPANT_COOKIE_SECRET, Date.now(), "meet");
    return credential ? hostFor(credential.userHash) : null;
  }
  const testEnabled = process.env.ZOOM_TEST_HOST_ENABLED === "1";
  if ((!realHostsEnabled() && !testEnabled) || surface !== "zoom") return null;
  const credential = readZoomHostCookie((await cookies()).get(ZOOM_HOST_COOKIE)?.value, env().PARTICIPANT_COOKIE_SECRET);
  if (!credential) return null;
  // A disabled test flag invalidates existing test credentials too. Conversely,
  // enabling it without a provider admits only the fixed test identity,
  // never a real user's previously issued cookie.
  const isTestHost = credential.userHash === hashZoomUser(ZOOM_TEST_HOST_UID, env().API_TOKEN_PEPPER);
  if (isTestHost ? !testEnabled : !realHostsEnabled()) return null;
  return hostFor(credential.userHash);
}

async function hostFor(userHash: string): Promise<ZoomHost> {
  const { data, error } = await db().from("workspaces").select("id")
    .eq("kind", "zoom").eq("zoom_user_hash", userHash).maybeSingle();
  if (error) throw error;
  return { userHash, workspaceId: data?.id ?? null };
}

export async function requireZoomHost(): Promise<ZoomHost>;
export async function requireZoomHost(code: string): Promise<ZoomHostRoom>;
export async function requireZoomHost(code?: string): Promise<ZoomHost | ZoomHostRoom> {
  const host = await currentZoomHost();
  if (!host) throw new ZoomHostRequired("zoom_host_required");
  if (code === undefined) return host;
  const parsed = roomCodeSchema.safeParse(code);
  if (!parsed.success || !host.workspaceId) throw new ZoomResourceNotFound("room_not_found");
  const { data, error } = await db().from("rooms").select("id,code,name,status")
    .eq("code", parsed.data).eq("workspace_id", host.workspaceId).maybeSingle();
  if (error) throw error;
  if (!data || data.status === "prepared") throw new ZoomResourceNotFound("room_not_found");
  return { ...host, room: roomIdentity.parse(data) };
}

function throwZoomError(error: { code?: string; message: string }): never {
  if (error.code === "PT404") throw new ZoomResourceNotFound("room_not_found");
  throw error;
}

/** Server library, not a public mutation endpoint. Stage 2's Server Actions
 * call these Origin-checked operations and return only their allowlisted DTOs. */
export async function startZoomRoom(input: ZoomStartInput): Promise<ZoomStartResult> {
  await assertSameOrigin();
  const parsed = startInputSchema.parse(input);
  const host = await requireZoomHost();
  const address = zoomStartIp(await headers(), env().APP_URL, env().TRUSTED_CLIENT_IP_HEADER || undefined);
  if (!address) throw new ZoomStartIpUnavailable("zoom_start_ip_unavailable");
  const result = await startAnonymousRoom(host.userHash, address, parsed);
  // The cookie was signed when Zoom loaded the panel, possibly hours ago.
  // Re-sign it at Start so a room started late in a long meeting does not
  // drop its host to the audience view mid-session (L1 round 1). Only an
  // already-verified credential is extended. It no longer outlives the room:
  // that held while rooms closed at 6 hours, and L4 moved the close to 48
  // (closed room with no way back, `2026-10-07`).
  if (result.kind === "started") {
    const vendor = (await hostSurface()) ?? "zoom";
    const { name, options } = hostCookie(vendor);
    (await cookies()).set(name, signZoomHostCookie(host.userHash, env().PARTICIPANT_COOKIE_SECRET, Date.now(), vendor), options);
  }
  return result;
}

/** The start itself, for any caller that has already verified who the host
 * is: the Zoom panel (its cookie) and the ChatGPT plugin prototype (OpenAI's
 * user id on a request from OpenAI's published ranges). `ipActor` is what
 * the per-IP limit counts: the connection address for Zoom, the user for
 * ChatGPT, whose requests all arrive from OpenAI's servers. */
export async function startAnonymousRoom(userHash: string, ipActor: string, input: ZoomStartInput): Promise<ZoomStartResult> {
  const parsed = startInputSchema.parse(input);
  let code = newRoomCode();
  for (let attempt = 0; attempt < 5; attempt++) {
    const day = new Date().toISOString().slice(0, 10);
    const pepper = env().API_TOKEN_PEPPER;
    const { data, error } = await db().rpc("start_zoom_room", {
      p_user_hash: userHash, p_user_day_hash: hashZoomStartActor(userHash, day, "user", pepper),
      p_ip_day_hash: hashZoomStartActor(ipActor, day, "ip", pepper), p_day: day,
      p_code: code, p_local_time: parsed.localTime, p_request_id: parsed.requestId, p_confirm_room_id: parsed.confirmRoomId,
    });
    if (!error) return rpcStartSchema.parse(data);
    if (error.message === "zoom_day_changed") continue;
    if (error.code === "23505" && error.message.includes("rooms_code_key")) { code = newRoomCode(); continue; }
    throwZoomError(error);
  }
  throw new Error("zoom_start_unavailable");
}

export async function zoomOpenRoom(): Promise<ZoomRoomSummary | null> {
  const host = await currentZoomHost();
  if (!host?.workspaceId) return null;
  const { data, error } = await db().rpc("zoom_host_panel", { p_user_hash: host.userHash });
  if (error) throw error;
  if (!data) return null;
  return panelSchema.parse(data).room;
}

async function retainedZoomRooms(workspaceId: string) {
  const { data, error } = await db().from("rooms").select("id,status,opened_at,closed_at")
    .eq("workspace_id", workspaceId).order("opened_at", { ascending: false }).order("id");
  if (error) throw error;
  return (data ?? []).filter(room => isRetainedZoomRoom(room));
}

/** Keep remains discoverable in a later meeting, including with no open room.
 * No room handles or source credential are needed by the start-screen client. */
export async function zoomRetainedRoomCount(): Promise<number> {
  const host = await currentZoomHost();
  return host?.workspaceId ? (await retainedZoomRooms(host.workspaceId)).length : 0;
}

/** Server-to-server hosts use a verified hash, never a fabricated browser
 * cookie. Only retained room summaries leave this seam; no audience text. */
export async function anonymousHostRooms(userHash: string): Promise<{ workspaceId: string | null; rooms: ZoomRoomSummary[] }> {
  const host = await hostFor(userHash);
  if (!host.workspaceId) return { workspaceId: null, rooms: [] };
  const { data, error } = await db().from("rooms")
    .select("id,code,name,status,opened_at,closed_at,questions(count)")
    .eq("workspace_id", host.workspaceId).order("opened_at", { ascending: false }).order("id");
  if (error) throw error;
  const now = Date.now();
  const rooms = (data ?? []).filter(room => isRetainedZoomRoom(room, now)).map(room => summarySchema.parse({
    ...room, status: room.status === "open" && Date.parse(room.opened_at ?? "") + ZOOM_OPEN_MAX_SECONDS * 1000 <= now ? "closed" : room.status,
    questionCount: room.questions[0]?.count ?? 0,
  }));
  return { workspaceId: host.workspaceId, rooms };
}

/** Ownership is resolved by hash before a vendor action touches its code. */
export async function anonymousHostRoom(userHash: string, code: string): Promise<ZoomRoomSummary> {
  const parsed = roomCodeSchema.safeParse(code);
  if (!parsed.success) throw new ZoomResourceNotFound("room_not_found");
  const room = (await anonymousHostRooms(userHash)).rooms.find(room => room.code === parsed.data);
  if (!room) throw new ZoomResourceNotFound("room_not_found");
  return room;
}

export async function closeAnonymousRoom(userHash: string, code: string): Promise<void> {
  const room = await anonymousHostRoom(userHash, code);
  const { error } = await db().rpc("close_zoom_room", { p_user_hash: userHash, p_room_id: room.id });
  if (error) throwZoomError(error);
}

/** Same whole-workspace ticket as the browser host's Keep, with SQL rechecking
 * ownership and retention if Keep or cleanup races the read. */
export async function issueKeepTicketFor(userHash: string): Promise<{ ticket: string; expiresAt: string }> {
  const { rooms } = await anonymousHostRooms(userHash);
  if (!rooms[0]) throw new ZoomResourceNotFound("room_not_found");
  return issueKeepForRoom(userHash, rooms[0].id);
}

async function issueKeepForRoom(userHash: string, roomId: string): Promise<{ ticket: string; expiresAt: string }> {
  const ticket = mintZoomKeepTicket();
  const { data, error } = await db().rpc("issue_zoom_keep_ticket", {
    p_user_hash: userHash, p_room_id: roomId, p_ticket_hash: hashZoomKeepTicket(ticket)!,
  });
  if (error) throwZoomError(error);
  if (!data) throw new ZoomResourceNotFound("room_not_found");
  return { ticket, expiresAt: data.expires_at };
}

export async function zoomHostPanel(code: string): Promise<ZoomHostPanel> {
  const host = await requireZoomHost(code);
  const { data, error } = await db().rpc("zoom_host_panel", { p_user_hash: host.userHash, p_code: host.room.code });
  if (error) throwZoomError(error);
  if (!data) throw new ZoomResourceNotFound("room_not_found");
  return panelSchema.parse(data);
}

export async function closeZoomRoom(code: string): Promise<void> {
  await assertSameOrigin();
  const host = await requireZoomHost(code);
  const { error } = await db().rpc("close_zoom_room", { p_user_hash: host.userHash, p_room_id: host.room.id });
  if (error) throwZoomError(error);
}

export async function moderateZoomQuestion(code: string, questionId: string, approve: boolean): Promise<void> {
  await assertSameOrigin();
  z.uuid().parse(questionId); z.boolean().parse(approve);
  const host = await requireZoomHost(code);
  const { error } = await db().rpc("moderate_zoom_question", {
    p_user_hash: host.userHash, p_room_id: host.room.id, p_question_id: questionId, p_approve: approve,
  });
  if (error) throwZoomError(error);
}

/** A random, single-use bearer ticket for the separate member keep flow. Only
 * its hash enters SQL. Issuing again deliberately invalidates the earlier one. */
export async function issueZoomKeepTicket(code?: string): Promise<{ ticket: string; expiresAt: string }> {
  await assertSameOrigin();
  // The existing RPC authorizes one room then issues for its whole workspace.
  // Home supplies no room id; select a surviving owned room on the server and
  // let SQL recheck ownership/expiry if a keep or cleanup races this lookup.
  let host: ZoomHost;
  let roomId: string | undefined;
  if (code !== undefined) {
    const owner = await requireZoomHost(code);
    host = owner;
    roomId = owner.room.id;
  } else {
    host = await requireZoomHost();
    roomId = host.workspaceId ? (await retainedZoomRooms(host.workspaceId))[0]?.id : undefined;
  }
  if (!roomId) throw new ZoomResourceNotFound("room_not_found");
  return issueKeepForRoom(host.userHash, roomId);
}

/** A one-time link that opens this host's panel in another browser — the
 * second screen a presenter runs Zoom beside, or a phone. Zoom's app webview
 * blocks `window.open`, so the panel shows the link to copy rather than
 * opening it. Only the hash enters SQL; issuing again voids the earlier link. */
export async function issueZoomHostHandoff(): Promise<{ ticket: string; expiresAt: string }> {
  await assertSameOrigin();
  const host = await requireZoomHost();
  if (!host.workspaceId) throw new ZoomResourceNotFound("room_not_found");
  return issueHostHandoffFor(host.userHash);
}

/** The handoff for an already-verified host hash (the ChatGPT prototype). */
export async function issueHostHandoffFor(userHash: string): Promise<{ ticket: string; expiresAt: string }> {
  const ticket = mintZoomKeepTicket();
  const { data, error } = await db().rpc("issue_zoom_host_handoff", {
    p_user_hash: userHash, p_ticket_hash: hashZoomHandoffTicket(ticket)!,
  });
  if (error) throwZoomError(error);
  if (!data) throw new ZoomResourceNotFound("room_not_found");
  return { ticket, expiresAt: data.expires_at };
}

const redeemedSchema = z.object({ userHash: z.string().regex(/^[0-9a-f]{64}$/), openRoomCode: roomCodeSchema.nullable() });
/** Spends a handoff code and signs its host into this browser. Called from
 * the `/h` confirmation, never from a GET, so link scanners and browser
 * prefetch cannot use the code up. Returns where to send the host, or null
 * for a code that is unknown, used or expired. */
export async function redeemZoomHostHandoff(ticket: string): Promise<{ openRoomCode: string | null } | null> {
  await assertSameOrigin();
  const hash = hashZoomHandoffTicket(ticket);
  if (!hash || !zoomHostEnabled()) return null;
  const { data, error } = await db().rpc("redeem_zoom_host_handoff", { p_ticket_hash: hash });
  if (error) throw error;
  if (!data) return null;
  const redeemed = redeemedSchema.parse(data);
  const isTestHost = redeemed.userHash === hashZoomUser(ZOOM_TEST_HOST_UID, env().API_TOKEN_PEPPER);
  if (isTestHost ? process.env.ZOOM_TEST_HOST_ENABLED !== "1" : !realHostsEnabled()) return null;
  (await cookies()).set(ZOOM_HOST_COOKIE, signZoomHostCookie(redeemed.userHash, env().PARTICIPANT_COOKIE_SECRET), zoomHostCookieOptions);
  return { openRoomCode: redeemed.openRoomCode };
}

function zoomHostEnabled(): boolean {
  return realHostsEnabled() || process.env.ZOOM_TEST_HOST_ENABLED === "1";
}

/** Surveys on a host's own anonymous room, for the Zoom host panel. The same
 * room-bound aggregate the member console reads, after the Zoom host
 * credential proves the room is theirs (L2). */
export async function zoomHostSurveys(code: string): Promise<Survey[]> {
  const host = await requireZoomHost(code);
  const { data, error } = await db().rpc("room_report", { p_room_id: host.room.id });
  if (error) throw error;
  return z.object({ surveys: z.array(memberSurvey).max(MAX_SURVEYS_PER_ROOM) }).parse(data).surveys;
}

/** Authorizes a survey write on a host's own room. Origin first, then the
 * credential and ownership; the rate bucket is the host's, as a member's is
 * theirs on the console (`surveys`, 60 a minute). */
export async function zoomSurveyRoom(code: string) {
  await assertSameOrigin();
  const host = await requireZoomHost(code);
  const limited = await rateLimit(host.workspaceId!, `zoom:${host.userHash}`, "surveys", 60);
  return { roomId: host.room.id, code: host.room.code, limited };
}

/** Whether a host-controls code can still be used, without spending it, so
 * the `/h` page can say "expired or already used" before anyone clicks. A
 * read only: a link preview that renders the page uses nothing up. */
export async function zoomHandoffUsable(ticket: string): Promise<boolean> {
  const hash = hashZoomHandoffTicket(ticket);
  if (!hash || !zoomHostEnabled()) return false;
  const { data, error } = await db().from("zoom_host_handoffs").select("token_hash")
    .eq("token_hash", hash).gt("expires_at", new Date().toISOString()).maybeSingle();
  if (error) throw error;
  return !!data;
}

/* ── Google Meet host sign-in (owner, 2026-10-02; Google Identity Services
   since 2026-10-06, `src/lib/google-sign-in.ts`) ─────────────────────────────
   `/embed/meet/sign-in` has verified a Google ID token carrying this browser's
   nonce. What happens next is the one way a Meet host credential is minted. */

export class MeetSignInUnavailable extends Error {}
/** The nonce was already spent: the same token, posted again. */
export class MeetSignInSpent extends Error {}

/** Spends the nonce, then makes this browser the Meet host `google:<subject>`:
 *  the same keyed hash and the same `askone_meet_host` cookie as the pop-up
 *  sign-in before it, so a returning host finds the same rooms.
 *
 *  The spend is the primary key of `meet_sign_ins` — its request hash is the
 *  nonce's purpose-labelled SHA-256, nothing about the person — so a token can
 *  be used once even by someone who copied both it and the nonce cookie. The
 *  row lives only until `until` (whichever of the token and the nonce lapses
 *  first, after which neither can be replayed anyway); the 15-minute expiry
 *  job removes it. No account hash, address hash, email or name is stored. */
export async function completeMeetSignIn(subject: string, nonce: string, until: number): Promise<void> {
  if (!meetHostEnabled() || (await hostSurface()) !== "meet") throw new MeetSignInUnavailable("meet_sign_in_unavailable");
  const hash = hashMeetSignIn(nonce);
  const now = Date.now();
  if (!hash || until <= now) throw new MeetSignInSpent("meet_sign_in_spent");
  const userHash = hashZoomUser(`${MEET_UID_PREFIX}${subject}`, env().API_TOKEN_PEPPER);
  const { error } = await db().from("meet_sign_ins").insert({ request_hash: hash,
    created_at: new Date(now).toISOString(), expires_at: new Date(until).toISOString() });
  // 23505: the primary key — this nonce was spent before.
  if (error?.code === "23505") throw new MeetSignInSpent("meet_sign_in_spent");
  if (error) throw error;
  const { name, options } = hostCookie("meet");
  (await cookies()).set(name, signZoomHostCookie(userHash, env().PARTICIPANT_COOKIE_SECRET, now, "meet"), options);
}
