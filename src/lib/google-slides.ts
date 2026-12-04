import "server-only";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { env } from "./env";
import { boundedJson } from "./api-transport";
import { ApiError } from "./api-contract";
import { GoogleKeysUnavailable, MAX_ID_TOKEN_LENGTH } from "./google-id-token";
import { googleSlidesEnabled, verifySlidesCaller } from "./google-slides-auth";
import { DRIVE_FILE_SCOPE, renderSlidesCard, slidesConfirmCard, slidesFileGrantResponse, slidesHomeCard, slidesLinkResponse } from "./google-slides-cards";
import { SLIDES_COPY as copy } from "./google-slides-copy";
import { joinSlideId } from "./google-slides-requests";
import { writeJoinSlides } from "./google-slides-api";
import { anonymousHostRoom, anonymousHostRooms, closeAnonymousRoom, issueHostHandoffFor, issueKeepTicketFor,
  startAnonymousRoom, ZoomResourceNotFound, type ZoomRoomSummary } from "./zoom-host";
import { roomCode } from "./validation";
import { rateLimit } from "./rate-limit";

// Strip every field we don't use, including profile, document title and form
// inputs. Neither the full event nor provider errors may reach a log line.
const eventSchema = z.object({
  authorizationEventObject: z.object({ userIdToken: z.string().min(1).max(MAX_ID_TOKEN_LENGTH),
    userOAuthToken: z.string().min(1).max(8192).optional(), authorizedScopes: z.array(z.string().max(256)).max(100).default([]) }),
  commonEventObject: z.object({ hostApp: z.literal("SLIDES"),
    parameters: z.object({ action: z.enum(["home", "start", "insert", "update", "close-confirm", "close", "admin", "keep"]).optional(),
      requestId: z.uuid().optional(), code: roomCode.optional(), confirmRoomId: z.uuid().optional(),
      localTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).optional() }).default({}),
    timeZone: z.object({ id: z.string().max(64) }).optional(),
  }),
  slides: z.object({ id: z.string().regex(/^[A-Za-z0-9_-]{1,256}$/).optional(), addonHasFileScopePermission: z.boolean().default(false) }).default({ addonHasFileScopePermission: false }),
});
type SlidesEvent = z.infer<typeof eventSchema>;
const json = (value: unknown, status = 200, retryAfter?: number) => Response.json(value, {
  status, headers: { "Cache-Control": "private, no-store", ...(retryAfter ? { "Retry-After": String(retryAfter) } : {}) },
});
const absent = () => json({ error: "not_found" }, 404);

function localTime(zone: string | undefined) {
  try { return new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: zone || "UTC" }).format(new Date()); }
  catch { return new Date().toISOString().slice(11, 16); }
}
function canWriteDeck(event: SlidesEvent) {
  return !!event.slides.id && event.slides.addonHasFileScopePermission
    && event.authorizationEventObject.authorizedScopes.includes(DRIVE_FILE_SCOPE) && !!event.authorizationEventObject.userOAuthToken;
}
async function updateDeck(event: SlidesEvent, code: string, origin: string, insertId?: string) {
  return writeJoinSlides(event.slides.id!, event.authorizationEventObject.userOAuthToken!, code, origin, insertId);
}

/** Server-to-server callbacks are authenticated twice, instead of using any
 * browser cookie. A supplied browser Origin must still be ours; Google sends
 * none. This exception is confined to this vendor transport. */
export async function slidesPost(request: Request): Promise<Response> {
  if (!googleSlidesEnabled()) return absent();
  let home: ((notice?: string, override?: ZoomRoomSummary) => Response) | undefined;
  try {
    const config = env();
    const origin = new URL(config.APP_URL).origin;
    if (request.headers.has("origin") && request.headers.get("origin") !== origin) return json({ error: "invalid_origin" }, 403);
    if (new URL(request.url).search) return json({ error: "invalid_request" }, 400);
    if (request.headers.get("content-type")?.split(";")[0].trim() !== "application/json") return json({ error: "unsupported_media_type" }, 415);
    const parsed = eventSchema.safeParse(await boundedJson(request));
    if (!parsed.success) return json({ error: "invalid_request" }, 400);
    const event = parsed.data;
    const initial = event.commonEventObject.parameters.action === undefined;
    const caller = await verifySlidesCaller(request.headers.get("authorization"), event.authorizationEventObject.userIdToken);
    if (!caller) return json({ error: "unauthorized" }, 401);
    const state = await anonymousHostRooms(caller.userHash);
    if (state.workspaceId) {
      const limited = await rateLimit(state.workspaceId, `slides:${caller.userHash}`, "slides", 60);
      if (limited) return json(renderSlidesCard(slidesHomeCard({ origin, room: state.rooms[0] ?? null, retainedCount: state.rooms.length,
        requestId: randomUUID(), localTime: localTime(event.commonEventObject.timeZone?.id), notice: limited.error }), initial), 429, limited.retryAfter);
    }
    const params = event.commonEventObject.parameters;
    const action = params.action ?? "home";
    home = (notice = initial && canWriteDeck(event) ? copy.fileReady : undefined, override) => json(renderSlidesCard(slidesHomeCard({ origin, room: override ?? state.rooms[0] ?? null,
      retainedCount: Math.max(state.rooms.length, override ? 1 : 0), requestId: randomUUID(), localTime: localTime(event.commonEventObject.timeZone?.id), notice }), initial));
    if (action === "home") return home();
    if (action === "start") {
      if (!params.requestId || !params.localTime) return json({ error: "invalid_request" }, 400);
      const started = await startAnonymousRoom(caller.userHash, caller.uid, { requestId: params.requestId,
        localTime: params.localTime, confirmRoomId: params.confirmRoomId });
      if (started.kind === "limited") return json(renderSlidesCard(slidesHomeCard({ origin, room: state.rooms[0] ?? null,
        retainedCount: state.rooms.length, requestId: randomUUID(), localTime: localTime(event.commonEventObject.timeZone?.id), notice: copy.limited })), 429, started.retryAfter);
      if (started.kind === "confirmation") return json(renderSlidesCard(slidesConfirmCard(origin,
        { ...started.room, status: "open" }, params.requestId, true, params.localTime)));
      // Recheck retention and ownership after Start (including a retry that
      // returns an older room), before carrying a code into the presentation.
      const room = await anonymousHostRoom(caller.userHash, started.room.code);
      if (room.status !== "open") return home(copy.closed, room);
      if (!canWriteDeck(event)) return home(copy.deckGrant, room);
      try {
        const count = await updateDeck(event, room.code, origin);
        return home(count ? copy.updated(count) : copy.noSlides, room);
      } catch (error) {
        console.error("slides-addon deck update failed", error instanceof Error ? error.message : "unknown");
        return home(copy.deckFailed, room);
      }
    }
    if (action === "admin" || action === "keep") {
      const issued = action === "admin" ? await issueHostHandoffFor(caller.userHash) : await issueKeepTicketFor(caller.userHash);
      return json(slidesLinkResponse(new URL(`/${action === "admin" ? "h" : "k"}/${issued.ticket}`, origin).href));
    }
    if (!params.code) return json({ error: "invalid_request" }, 400);
    const room = await anonymousHostRoom(caller.userHash, params.code);
    if (action === "close-confirm") return room.status === "open"
      ? json(renderSlidesCard(slidesConfirmCard(origin, room, randomUUID(), false))) : home(copy.closed, room);
    if (action === "close") {
      if (params.confirmRoomId !== room.id) return json({ error: "invalid_request" }, 400);
      await closeAnonymousRoom(caller.userHash, room.code);
      return home(copy.closed, { ...room, status: "closed" });
    }
    if (room.status !== "open") return home(copy.closed, room);
    if (action === "insert" && !params.requestId) return json({ error: "invalid_request" }, 400);
    // Scopes and per-file permission are separate. Only Insert/Update asks for
    // either; Start and all room/link actions work without a deck grant.
    if (!event.authorizationEventObject.authorizedScopes.includes(DRIVE_FILE_SCOPE)) {
      return json({ requesting_google_scopes: { scopes: [DRIVE_FILE_SCOPE] } });
    }
    if (!event.slides.addonHasFileScopePermission) return json(slidesFileGrantResponse());
    if (!canWriteDeck(event)) return home(copy.grant, room);
    const count = await updateDeck(event, room.code, origin, action === "insert" ? joinSlideId(params.requestId!) : undefined);
    return home(action === "insert" ? copy.inserted : count ? copy.updated(count) : copy.noSlides, room);
  } catch (error) {
    if (error instanceof ZoomResourceNotFound) return absent();
    if (error instanceof GoogleKeysUnavailable) {
      // Which fetch failed (timeout, network, Google's status) or that a
      // failure in the last minute is still being honoured; never a token.
      console.error("slides-addon google keys unavailable", error.message);
      return json({ error: "temporarily_unavailable" }, 503, 60);
    }
    if (error instanceof SyntaxError) return json({ error: "invalid_request" }, 400);
    if (error instanceof ApiError) return json({ error: error.code }, error.status);
    // The message only (a Slides step and status, or a database error code),
    // like the ChatGPT plugin: never the event, a token or a provider body.
    console.error("slides-addon failed", error instanceof Error ? error.message : "unknown");
    return home ? home(copy.retry) : json({ error: "temporarily_unavailable" }, 503, 5);
  }
}
