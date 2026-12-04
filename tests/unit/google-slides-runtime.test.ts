import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  enabled: vi.fn(), verify: vi.fn(), rooms: vi.fn(), room: vi.fn(), start: vi.fn(), close: vi.fn(),
  handoff: vi.fn(), keep: vi.fn(), rate: vi.fn(), write: vi.fn(), resolve: vi.fn(), qr: vi.fn(), db: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/env", () => ({ env: () => ({ APP_URL: "https://askone.test" }) }));
vi.mock("@/lib/db", () => ({ db: mocks.db }));
vi.mock("@/lib/api-tokens", () => ({ requireApiToken: vi.fn(), requireApiWrite: vi.fn() }));
vi.mock("@/lib/google-slides-auth", () => ({ googleSlidesEnabled: mocks.enabled, verifySlidesCaller: mocks.verify }));
vi.mock("@/lib/zoom-host", () => ({
  anonymousHostRooms: mocks.rooms, anonymousHostRoom: mocks.room, startAnonymousRoom: mocks.start,
  closeAnonymousRoom: mocks.close, issueHostHandoffFor: mocks.handoff, issueKeepTicketFor: mocks.keep,
  ZoomResourceNotFound: class ZoomResourceNotFound extends Error {},
}));
vi.mock("@/lib/rate-limit", () => ({ rateLimit: mocks.rate }));
vi.mock("@/lib/google-slides-api", () => ({ writeJoinSlides: mocks.write }));
vi.mock("@/lib/rooms", () => ({ resolveRoom: mocks.resolve }));
vi.mock("@/lib/qr", () => ({ joinCode: mocks.qr }));

import { slidesPost } from "@/lib/google-slides";
import { DRIVE_FILE_SCOPE, escapeCardText, slidesConfirmCard, slidesHomeCard, type SlidesCard } from "@/lib/google-slides-cards";
import { SLIDES_COPY as copy } from "@/lib/google-slides-copy";
import { ANONYMOUS_HOST_IDENTITY_NOTE, ANONYMOUS_HOST_NO_ACCOUNT } from "@/lib/anonymous-host-copy";
import { ZOOM_LIFETIME_SENTENCE } from "@/lib/zoom-policy";
import { ROOM_ACTIONS } from "@/components/screens/room-actions";
import { GoogleKeysUnavailable } from "@/lib/google-id-token";
import { ZoomResourceNotFound, type ZoomRoomSummary } from "@/lib/zoom-host";
import { GET as qrGet } from "@/app/api/slides/qr/[code]/route";

// Real handler, bounded body parser, card builders and route. Only verified
// identity, host/database operations, actor rate limits and providers are faked.
const origin = "https://askone.test";
const requestId = "a1111111-1111-4111-8111-111111111111";
const otherId = "b2222222-2222-4222-8222-222222222222";
const caller = { userHash: "a".repeat(64), uid: "google:verified-subject" };
const room: ZoomRoomSummary = { id: otherId, code: "ABC234", name: "Audience questions", status: "open", questionCount: 3 };
type CardAction = { function: string; parameters: { key: string; value: string }[] };
type CardButton = { text: string; onClick: { action?: CardAction; openDynamicLinkAction?: CardAction; openLink?: { url: string } } };
type Navigation = { pushCard?: SlidesCard; updateCard?: SlidesCard };
type CardResponse = { action?: { navigations: Navigation[] }; renderActions?: { action?: { navigations?: Navigation[]; link?: { url: string; openAs: string } } } };

function buttons(card: SlidesCard): CardButton[] {
  return card.sections.flatMap(section => section.widgets.flatMap(widget => {
    const shaped = widget as { buttonList?: { buttons: CardButton[] }; decoratedText?: { button?: CardButton } };
    return shaped.buttonList?.buttons ?? (shaped.decoratedText?.button ? [shaped.decoratedText.button] : []);
  }));
}
function parameters(button: CardButton) {
  const action = button.onClick.action ?? button.onClick.openDynamicLinkAction;
  expect(action?.function).toBe(`${origin}/api/slides/events`);
  return Object.fromEntries(action!.parameters.map(({ key, value }) => [key, value]));
}
function findAction(card: SlidesCard, name: string) {
  const button = buttons(card).find(button => {
    const action = button.onClick.action ?? button.onClick.openDynamicLinkAction;
    return action?.parameters.some(parameter => parameter.key === "action" && parameter.value === name);
  });
  expect(button).toBeDefined();
  return button!;
}
async function responseCard(response: Response, initial = false) {
  const body = await response.json() as CardResponse;
  if (initial) {
    expect(body.renderActions).toBeUndefined();
    expect(body.action?.navigations[0].pushCard).toBeDefined();
    return body.action!.navigations[0].pushCard!;
  }
  expect(body.action).toBeUndefined();
  expect(body.renderActions?.action?.navigations?.[0].updateCard).toBeDefined();
  return body.renderActions!.action!.navigations![0].updateCard!;
}
function event(params: Record<string, string> = {}, grant = false) {
  return {
    authorizationEventObject: { userIdToken: "user-id-token", userOAuthToken: grant ? "transient-access-token" : undefined,
      authorizedScopes: grant ? [DRIVE_FILE_SCOPE] : [] },
    commonEventObject: { hostApp: "SLIDES", parameters: params, timeZone: { id: "Europe/Warsaw" } },
    slides: { id: "active_deck-123" as string | undefined, addonHasFileScopePermission: grant },
  };
}
function request(body: unknown, options: { url?: string; headers?: Record<string, string>; raw?: boolean } = {}) {
  return new Request(options.url ?? `${origin}/api/slides/events`, { method: "POST",
    headers: { "content-type": "application/json", authorization: "Bearer system-id-token", ...options.headers },
    body: options.raw ? String(body) : JSON.stringify(body) });
}
const post = (params: Record<string, string> = {}, grant = false) => slidesPost(request(event(params, grant)));
const startParams = { action: "start", requestId, localTime: "14:05" };
function noHostWrites() {
  for (const fn of [mocks.start, mocks.close, mocks.handoff, mocks.keep, mocks.write]) expect(fn).not.toHaveBeenCalled();
}

beforeEach(() => {
  vi.clearAllMocks();
  for (const fn of Object.values(mocks)) fn.mockReset();
  mocks.enabled.mockReturnValue(true);
  mocks.verify.mockResolvedValue(caller);
  mocks.rooms.mockResolvedValue({ workspaceId: "workspace-only", rooms: [room] });
  mocks.room.mockResolvedValue(room);
  mocks.start.mockResolvedValue({ kind: "started", room });
  mocks.close.mockResolvedValue(undefined);
  mocks.handoff.mockResolvedValue({ ticket: "fresh-private-handoff" });
  mocks.keep.mockResolvedValue({ ticket: "fresh-private-keep" });
  mocks.rate.mockResolvedValue(null);
  mocks.write.mockResolvedValue(2);
  mocks.resolve.mockResolvedValue({ room: { code: room.code } });
  mocks.qr.mockResolvedValue({ png: `data:image/png;base64,${Buffer.from([137, 80, 78, 71]).toString("base64")}` });
  mocks.db.mockImplementation(() => { throw new Error("Unexpected direct database access"); });
});
afterEach(() => vi.useRealTimers());

describe("Google Slides callback boundary", () => {
  it("is absent with the integration disabled, before parsing or authentication", async () => {
    mocks.enabled.mockReturnValue(false);
    const response = await slidesPost(request("not JSON", { raw: true }));
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: "not_found" });
    expect(mocks.verify).not.toHaveBeenCalled(); expect(mocks.rooms).not.toHaveBeenCalled(); noHostWrites();
  });
  it.each([
    ["foreign origin", () => request(event(), { headers: { origin: "https://attacker.test" } }), 403],
    ["null origin", () => request(event(), { headers: { origin: "null" } }), 403],
    ["query credential", () => request(event(), { url: `${origin}/api/slides/events?code=secret` }), 400],
    ["wrong media type", () => request(event(), { headers: { "content-type": "text/plain" } }), 415],
    ["malformed JSON", () => request("{", { raw: true }), 400],
    ["oversize body", () => request("x".repeat(16_385), { raw: true }), 413],
    ["wrong host", () => request({ ...event(), commonEventObject: { hostApp: "MEET" } }), 400],
    ["absent user token", () => request({ ...event(), authorizationEventObject: {} }), 400],
    ["unknown action", () => request(event({ action: "delete-everything" })), 400],
    ["invalid room code", () => request(event({ action: "update", code: "<script>" })), 400],
    ["invalid request UUID", () => request(event({ ...startParams, requestId: "not-a-uuid" })), 400],
    ["invalid local clock", () => request(event({ ...startParams, localTime: "24:01" })), 400],
  ] as const)("refuses %s before identity or data access", async (_name, build, status) => {
    const response = await slidesPost(build());
    expect(response.status).toBe(status);
    expect(response.headers.get("cache-control")).toContain("no-store");
    expect(mocks.verify).not.toHaveBeenCalled(); expect(mocks.rooms).not.toHaveBeenCalled();
    expect(mocks.db).not.toHaveBeenCalled(); noHostWrites();
  });
  it("requires both verified tokens before a host lookup, regardless of browser cookies", async () => {
    mocks.verify.mockResolvedValue(null);
    const response = await slidesPost(request(event(startParams), { headers: { cookie: "__session=member; askone_zoom_host=host; visitor=participant" } }));
    expect(response.status).toBe(401);
    expect(mocks.verify).toHaveBeenCalledWith("Bearer system-id-token", "user-id-token");
    expect(mocks.rooms).not.toHaveBeenCalled(); expect(mocks.db).not.toHaveBeenCalled(); noHostWrites();
  });
  it("makes a Google key outage retryable before any database access", async () => {
    mocks.verify.mockRejectedValue(new GoogleKeysUnavailable());
    const response = await post();
    expect(response.status).toBe(503); expect(response.headers.get("retry-after")).toBe("60");
    expect(await response.json()).toEqual({ error: "temporarily_unavailable" });
    expect(mocks.rooms).not.toHaveBeenCalled(); noHostWrites();
  });
  it("loads a homepage without creating data or issuing private links and uses the verified hash", async () => {
    const response = await slidesPost(request(event(), { headers: { origin } }));
    expect(response.status).toBe(200);
    const card = await responseCard(response, true);
    expect(mocks.rooms).toHaveBeenCalledWith(caller.userHash);
    expect(mocks.rate).toHaveBeenCalledWith("workspace-only", `slides:${caller.userHash}`, "slides", 60);
    expect(parameters(findAction(card, "start"))).toMatchObject({ action: "start", requestId: expect.stringMatching(/^[a-f0-9-]{36}$/), localTime: expect.stringMatching(/^\d{2}:\d{2}$/) });
    noHostWrites();
  });
  it("updates explicit refresh in place and renders a file-granted homepage without editing", async () => {
    await responseCard(await post({ action: "home" }));
    const card = await responseCard(await post({}, true), true);
    expect(JSON.stringify(card)).toContain(room.code);
    expect(JSON.stringify(card)).toContain(copy.fileReady);
    noHostWrites();
  });
  it("does not reserve a workspace or actor bucket for a first-time host", async () => {
    mocks.rooms.mockResolvedValue({ workspaceId: null, rooms: [] });
    await responseCard(await post(), true);
    expect(mocks.rate).not.toHaveBeenCalled(); noHostWrites();
  });
  it("refuses a rate-limited action with Retry-After while retaining the current room", async () => {
    mocks.rate.mockResolvedValue({ error: "Please wait before trying again.", retryAfter: 17 });
    const response = await post(startParams, true);
    expect(response.status).toBe(429); expect(response.headers.get("retry-after")).toBe("17");
    const card = await responseCard(response);
    expect(JSON.stringify(card)).toContain(room.code); expect(JSON.stringify(card)).toContain("Please wait");
    noHostWrites();
  });
  it("keeps the homepage push-card envelope when its verified actor is rate limited", async () => {
    mocks.rate.mockResolvedValue({ error: "Please wait before trying again.", retryAfter: 17 });
    const response = await post();
    expect(response.status).toBe(429);
    expect(JSON.stringify(await responseCard(response, true))).toContain(room.code);
    noHostWrites();
  });
});

describe("Google Slides room actions and deck consent", () => {
  it.each([{ action: "start", localTime: "14:05" }, { action: "start", requestId }] as Record<string, string>[])("requires both the card request UUID and stable local clock: %j", async params => {
    expect((await post(params)).status).toBe(400); noHostWrites();
  });
  it("preserves the original UUID, local time and exact room ID through replacement confirmation", async () => {
    vi.useFakeTimers(); vi.setSystemTime(new Date("2026-11-03T13:05:00Z"));
    mocks.start.mockResolvedValueOnce({ kind: "confirmation", room });
    const confirm = await responseCard(await post(startParams, true));
    expect(buttons(confirm)[0].text).toBe(copy.keepOpen);
    expect(parameters(buttons(confirm)[0])).toEqual({ action: "home" });
    const confirmedParams = parameters(findAction(confirm, "start"));
    expect(confirmedParams).toEqual({ ...startParams, code: room.code, confirmRoomId: room.id });
    expect(mocks.start).toHaveBeenCalledWith(caller.userHash, caller.uid, { requestId, localTime: "14:05", confirmRoomId: undefined });
    expect(mocks.close).not.toHaveBeenCalled(); expect(mocks.write).not.toHaveBeenCalled();
    vi.setSystemTime(new Date("2026-11-04T09:50:00Z"));
    await post(confirmedParams, true);
    expect(mocks.start).toHaveBeenLastCalledWith(caller.userHash, caller.uid, { requestId, localTime: "14:05", confirmRoomId: room.id });
    expect(mocks.room).toHaveBeenCalledWith(caller.userHash, room.code);
  });
  it("returns the current room and Retry-After for a transactional daily start limit", async () => {
    mocks.start.mockResolvedValue({ kind: "limited", limit: "user", retryAfter: 345 });
    const response = await post(startParams, true);
    expect(response.status).toBe(429); expect(response.headers.get("retry-after")).toBe("345");
    expect(JSON.stringify(await responseCard(response))).toContain(room.code);
    expect(mocks.write).not.toHaveBeenCalled(); expect(mocks.close).not.toHaveBeenCalled();
  });
  it("refreshes every recognized join slide on Start when the file grant already exists", async () => {
    const card = await responseCard(await post(startParams, true));
    expect(mocks.write).toHaveBeenCalledWith("active_deck-123", "transient-access-token", room.code, origin, undefined);
    expect(JSON.stringify(card)).toContain(copy.updated(2));
  });
  it.each(["none", "scope", "file", "token", "document"])("leaves the started room open with a visible warning and no OAuth prompt for missing %s grant", async missing => {
    const body = event(startParams, missing !== "none");
    if (missing === "scope") body.authorizationEventObject.authorizedScopes = [];
    if (missing === "file") body.slides.addonHasFileScopePermission = false;
    if (missing === "token") body.authorizationEventObject.userOAuthToken = undefined;
    if (missing === "document") body.slides.id = undefined;
    const response = await slidesPost(request(body));
    expect(response.status).toBe(200);
    const card = await responseCard(response);
    expect(JSON.stringify(card)).toContain(copy.deckGrant);
    expect(JSON.stringify(card)).toContain(room.code);
    expect(JSON.stringify(card)).not.toContain("requesting_google_scopes");
    expect(JSON.stringify(card)).not.toContain("requestFileScopeForActiveDocument");
    expect(mocks.write).not.toHaveBeenCalled(); expect(mocks.close).not.toHaveBeenCalled();
  });
  it("keeps the room and shows a recovery notice when an automatic deck write fails", async () => {
    mocks.write.mockRejectedValue(new Error("provider echoed transient-access-token active_deck-123"));
    const card = await responseCard(await post(startParams, true));
    expect(JSON.stringify(card)).toContain(copy.deckFailed);
    expect(JSON.stringify(card)).not.toContain("transient-access-token");
    expect(JSON.stringify(card)).not.toContain("active_deck-123");
    expect(mocks.close).not.toHaveBeenCalled();
  });
  it("rechecks a replayed Start room before carrying its invitation into the deck", async () => {
    mocks.room.mockResolvedValue({ ...room, status: "closed" });
    const card = await responseCard(await post(startParams, true));
    expect(JSON.stringify(card)).toContain(escapeCardText(copy.closed));
    expect(mocks.write).not.toHaveBeenCalled();
  });
  it.each(["insert", "update"])("requests OAuth and then active-file consent only for explicit %s", async action => {
    const params = { action, code: room.code, requestId };
    const response = await post(params);
    expect(await response.json()).toEqual({ requesting_google_scopes: { scopes: [DRIVE_FILE_SCOPE] } });
    const body = event(params, true); body.slides.addonHasFileScopePermission = false;
    expect(await (await slidesPost(request(body))).json()).toEqual({ renderActions: {
      hostAppAction: { editorAction: { requestFileScopeForActiveDocument: {} } },
    } });
    expect(mocks.write).not.toHaveBeenCalled();
    await post(params, true);
    expect(mocks.write).toHaveBeenCalledWith("active_deck-123", "transient-access-token", room.code, origin,
      action === "insert" ? `askone_join_${requestId.replaceAll("-", "")}` : undefined);
  });
  it("requires an insertion request UUID before asking for any scope", async () => {
    const response = await post({ action: "insert", code: room.code });
    expect(response.status).toBe(400); expect(await response.json()).toEqual({ error: "invalid_request" });
    expect(mocks.write).not.toHaveBeenCalled();
  });
  it.each(["update", "close-confirm", "close"])("scopes %s by verified hash and makes foreign/missing rooms indistinguishable", async action => {
    mocks.room.mockRejectedValue(new ZoomResourceNotFound());
    for (const code of [room.code, "ZZZ999"]) {
      const response = await post({ action, code, confirmRoomId: room.id }, true);
      expect(response.status).toBe(404); expect(await response.json()).toEqual({ error: "not_found" });
      expect(mocks.room).toHaveBeenLastCalledWith(caller.userHash, code);
    }
    noHostWrites();
  });
  it("requires close confirmation for the exact authorized room before closing by hash and code", async () => {
    const card = await responseCard(await post({ action: "close-confirm", code: room.code }));
    expect(buttons(card)[0].text).toBe(copy.keepOpen);
    expect(mocks.close).not.toHaveBeenCalled();
    for (const confirmRoomId of [undefined, requestId]) {
      const params: Record<string, string> = { action: "close", code: room.code };
      if (confirmRoomId) params.confirmRoomId = confirmRoomId;
      expect((await post(params)).status).toBe(400);
    }
    expect(mocks.close).not.toHaveBeenCalled();
    await post(parameters(findAction(card, "close")));
    expect(mocks.close).toHaveBeenCalledWith(caller.userHash, room.code);
    expect(mocks.write).not.toHaveBeenCalled();
  });
  it.each(["admin", "keep"])("issues a fresh private %s link only on the explicit dynamic-link action", async action => {
    const card = await responseCard(await post(), true);
    const button = findAction(card, action);
    expect(button.onClick.openDynamicLinkAction).toBeDefined();
    noHostWrites();
    const response = await post(parameters(button));
    const body = await response.json() as CardResponse;
    const issued = action === "admin" ? mocks.handoff : mocks.keep;
    const other = action === "admin" ? mocks.keep : mocks.handoff;
    expect(issued).toHaveBeenCalledWith(caller.userHash); expect(other).not.toHaveBeenCalled();
    expect(body.renderActions?.action?.link).toEqual({
      url: `${origin}/${action === "admin" ? "h/fresh-private-handoff" : "k/fresh-private-keep"}`, openAs: "FULL_SIZE",
    });
    expect(JSON.stringify(body)).not.toContain(caller.uid); expect(JSON.stringify(body)).not.toContain(caller.userHash);
    expect(mocks.write).not.toHaveBeenCalled();
  });
});

describe("Google Slides card text", () => {
  it("escapes hostile names and notices in home and confirmation cards", () => {
    const hostile = { ...room, name: `<img src=x onerror='steal()'> & \"quoted\"` };
    // An open room's card carries no name, so the closed card is where one is rendered.
    const open = JSON.stringify(slidesHomeCard({ origin, requestId, localTime: "14:05", room: hostile, retainedCount: 1 }));
    expect(open).not.toContain("<img"); expect(open).not.toContain("steal()");
    const home = slidesHomeCard({ origin, requestId, localTime: "14:05", room: { ...hostile, status: "closed" }, retainedCount: 1, notice: "<script>alert(1)</script>" });
    const confirm = slidesConfirmCard(origin, hostile, requestId, true, "14:05");
    for (const card of [home, confirm]) {
      const serialized = JSON.stringify(card);
      expect(serialized).not.toContain("<img"); expect(serialized).not.toContain("<script>");
      expect(serialized).toContain("&lt;img"); expect(serialized).toContain("&amp;");
      expect(serialized).toContain("&#39;"); expect(serialized).toContain("&quot;");
    }
    expect(parameters(buttons(confirm)[0])).toEqual({ action: "home" });
  });
  it("shares the no-account, identity and lifetime claims with the meeting hosts", () => {
    expect(copy.noAccount).toBe(ANONYMOUS_HOST_NO_ACCOUNT);
    expect(copy.identity).toBe(ANONYMOUS_HOST_IDENTITY_NOTE.meet);
    expect(copy.lifetime).toBe(ZOOM_LIFETIME_SENTENCE);
  });
  // Every state that offers a button creating a room carries the consent line,
  // with Terms and Privacy linked inline, in the same section as that button.
  it.each([["no room", null], ["closed room", { ...room, status: "closed" as const }], ["open room", room]])(
    "puts the consent line beside Start in the %s state", (_, current) => {
      const card = slidesHomeCard({ origin, requestId, localTime: "14:05", room: current, retainedCount: current ? 1 : 0 });
      const section = card.sections.find(candidate => JSON.stringify(candidate).includes('"value":"start"'))!;
      const serialized = JSON.stringify(section);
      for (const claim of [copy.identity, copy.lifetime]) expect(serialized).toContain(escapeCardText(claim));
      expect(serialized).toContain(`By starting, you accept the <a href=\\"${origin}/terms\\">Terms</a> and <a href=\\"${origin}/privacy\\">Privacy Policy</a>.`);
      expect(serialized).toContain(escapeCardText(copy.noAccount));
    });
  it("leads an open room with its audience link, then host controls, with Close alone and the rest under More", () => {
    const card = slidesHomeCard({ origin, requestId, localTime: "14:05", room, retainedCount: 1 });
    expect(card.header).toEqual({ title: copy.open, subtitle: copy.code(room.code), imageUrl: `${origin}/meet-logo.png`, imageType: "SQUARE", imageAltText: "AskOne" });
    const [first, join, close, more] = card.sections;
    expect((first.widgets[0] as { decoratedText: { text: string; onClick: { openLink: { url: string } } } }).decoratedText)
      .toMatchObject({ text: "<b>askone.test/r/ABC234</b>", onClick: { openLink: { url: `${origin}/r/ABC234` } } });
    const name = (button: CardButton) => (button.onClick.action ?? button.onClick.openDynamicLinkAction)?.parameters.find(p => p.key === "action")?.value;
    const sectionActions = (section: typeof first) => buttons({ ...card, sections: [section] }).map(button => name(button) ?? button.text);
    expect(sectionActions(first)).toEqual(["home", "admin", copy.wall]);
    // One name for the projector tab: the Slides card says what the console says.
    expect(copy.wall).toBe(ROOM_ACTIONS.find(entry => entry.id === "projector")!.label);
    expect(sectionActions(join)).toEqual(["insert", "update"]);
    expect(sectionActions(close)).toEqual(["close-confirm"]);
    expect(more).toMatchObject({ header: copy.more, collapsible: true, uncollapsibleWidgetsCount: 0 });
    expect(sectionActions(more)).toEqual(["start", "keep", copy.guide]);
    // One blue action per state; the only other colour is Close's red.
    const colours = buttons(card).filter(button => "color" in button).map(button => name(button));
    expect(colours).toEqual(["admin", "close-confirm"]);
  });
});

describe("Google Slides public QR", () => {
  const get = (code: string) => qrGet(new Request(`${origin}/api/slides/qr/${encodeURIComponent(code)}`), { params: Promise.resolve({ code }) });
  it("is absent with the integration off without resolving or encoding anything", async () => {
    mocks.enabled.mockReturnValue(false);
    expect((await get(room.code)).status).toBe(404);
    expect(mocks.resolve).not.toHaveBeenCalled(); expect(mocks.qr).not.toHaveBeenCalled();
  });
  it("returns identical noncacheable empty 404s for malformed and nonexistent rooms", async () => {
    mocks.resolve.mockResolvedValue(null);
    const bad = await get("<bad>"); const missing = await get("ZZZ999");
    expect(bad.status).toBe(404); expect(missing.status).toBe(404);
    expect(await bad.text()).toBe(await missing.text());
    expect([...bad.headers]).toEqual([...missing.headers]);
    expect(missing.headers.get("cache-control")).toBe("no-store");
    expect(mocks.resolve).toHaveBeenCalledExactlyOnceWith("ZZZ999");
    expect(mocks.qr).not.toHaveBeenCalled();
  });
  it("serves only the existing room's first-party public join PNG and rechecks existence despite encoder cache", async () => {
    const response = await get(room.code);
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("image/png");
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(new Uint8Array([137, 80, 78, 71]));
    expect(mocks.qr).toHaveBeenCalledExactlyOnceWith(`${origin}/r/${room.code}`);
    mocks.resolve.mockResolvedValue(null);
    expect((await get(room.code)).status).toBe(404);
    expect(mocks.resolve).toHaveBeenCalledTimes(2); expect(mocks.qr).toHaveBeenCalledTimes(1);
    noHostWrites();
  });
});
