import { describe, expect, it, vi } from "vitest";
import { connectMeet, connectZoom, ZOOM_CAPABILITIES, type MeetSdk, type ZoomSdk } from "@/lib/embed-bridge";
import { embedBase, embedUrl, parseEmbedCode, readEmbedState } from "@/lib/embed";
import { questionFeedHref } from "@/lib/feed";
import { isSameOrigin } from "@/lib/origin";

describe("public meeting state, never member authority", () => {
  it("accepts only versioned room codes and same-origin join links", () => {
    expect(readEmbedState('{"version":1,"code":"abc123","workspaceId":"forged"}')).toBe("ABC123");
    for (const input of [null, "not-json", { version: 2, code: "ABC123" }, { version: 1, code: "../rooms" }]) expect(readEmbedState(input)).toBeNull();
    expect(parseEmbedCode(" abc123 ", "https://askone.org")).toBe("ABC123");
    expect(parseEmbedCode("https://askone.org/r/abc123", "https://askone.org")).toBe("ABC123");
    expect(parseEmbedCode("https://evil.example/r/ABC123", "https://askone.org")).toBeNull();
    expect(parseEmbedCode("javascript:alert(1)", "https://askone.org")).toBeNull();
  });
  it("takes the code a browser produces when a person copies it off one of our own screens", () => {
    // `Marquee` draws six `.marquee__cell` spans, each a flex item and so a
    // block box, and every browser puts whitespace between block boxes on
    // copy. This is the exact paste the owner got out of the Meet side panel
    // on 2026-09-22, plus the newline form the same selection produces
    // elsewhere. Neither is exotic: it is what our own join code copies as.
    expect(parseEmbedCode("W Q Y J 7 G", "https://askone.org")).toBe("WQYJ7G");
    expect(parseEmbedCode("W\nQ\nY\nJ\n7\nG\n", "https://askone.org")).toBe("WQYJ7G");
    expect(parseEmbedCode("ab c1\u00a023 ", "https://askone.org")).toBe("ABC123");
    // Forgiving whitespace is not the same as forgiving anything else: the
    // strip may not turn a wrong input into a right one. Six characters is
    // still six characters, and the link branch is untouched by it.
    expect(parseEmbedCode("ABC 123 extra", "https://askone.org")).toBeNull();
    expect(parseEmbedCode("ABC12", "https://askone.org")).toBeNull();
    expect(parseEmbedCode("https://evil.example/r/AB C123", "https://askone.org")).toBeNull();
  });
  it("iframe fetches retain the app Origin check; the vendor is never an allowed mutation Origin", () => {
    expect(isSameOrigin("https://askone.org", "askone.org")).toBe(true);
    for (const origin of [null, "https://meet.google.com", "https://zoom.us"]) expect(isSameOrigin(origin, "askone.org")).toBe(false);
  });
  it("pagination stays inside the embed and retains the Meet bridge parameter", () => {
    const base = embedBase("meet", "ABC123", { meet_sdk: "bridge-value", evil: "ignored" });
    const href = questionFeedHref(base, { sort: "recent", cursor: null }, "answered");
    const url = new URL(href, "https://askone.org");
    expect(url.pathname).toBe("/embed/meet");
    expect(Object.fromEntries(url.searchParams)).toEqual({ code: "ABC123", meet_sdk: "bridge-value", sort: "recent", view: "answered" });
  });
  it.each([false, true])("initializes the actual Meet surface and passes the room through starting state (stage=%s)", async stage => {
    const client = { getActivityStartingState: vi.fn().mockResolvedValue({ additionalData: '{"version":1,"code":"ABC123"}' }), startActivity: vi.fn().mockResolvedValue(undefined),
      getFrameOpenReason: vi.fn().mockResolvedValue("OPEN_ADDON"), endActivity: vi.fn().mockResolvedValue(undefined) };
    const side = vi.fn().mockResolvedValue(client), main = vi.fn().mockResolvedValue(client);
    const sdk: MeetSdk = { addon: { createAddonSession: vi.fn().mockResolvedValue({ createSidePanelClient: side, createMainStageClient: main }) } };
    const bridge = await connectMeet(sdk, "123456", "https://askone.org", stage);
    expect(stage ? main : side).toHaveBeenCalledOnce(); expect(stage ? side : main).not.toHaveBeenCalled();
    expect(bridge.initialCode).toBe("ABC123");
    await bridge.start("ABC123");
    expect(client.startActivity).toHaveBeenCalledWith({ sidePanelUrl: embedUrl("https://askone.org", "meet", "ABC123"),
      mainStageUrl: embedUrl("https://askone.org", "meet", "ABC123", true), additionalData: '{"version":1,"code":"ABC123"}' });
  });
  it.each([["JOIN_ACTIVITY", true], ["OPEN_ADDON", false], ["START_ACTIVITY", false], ["UNKNOWN", false]] as const)(
    "marks a Meet side panel opened by %s as an attendee: %s", async (reason, attendee) => {
    const client = { getActivityStartingState: vi.fn().mockResolvedValue({}), startActivity: vi.fn(),
      getFrameOpenReason: vi.fn().mockResolvedValue(reason), endActivity: vi.fn() };
    const sdk: MeetSdk = { addon: { createAddonSession: vi.fn().mockResolvedValue({ createSidePanelClient: vi.fn().mockResolvedValue(client), createMainStageClient: vi.fn() }) } };
    const bridge = await connectMeet(sdk, "123456", "https://askone.org", false);
    expect(bridge.joinedActivity).toBe(attendee);
    // Only a confirmed host reason may clear an attendee marker (review L6-2).
    expect(bridge.hostOpened).toBe(reason === "OPEN_ADDON" || reason === "START_ACTIVITY");
  });
  it("counts a side panel whose open reason cannot be read as an attendee", async () => {
    const client = { getActivityStartingState: vi.fn().mockResolvedValue({}), startActivity: vi.fn(),
      getFrameOpenReason: vi.fn().mockRejectedValue(new Error("sdk")), endActivity: vi.fn() };
    const sdk: MeetSdk = { addon: { createAddonSession: vi.fn().mockResolvedValue({ createSidePanelClient: vi.fn().mockResolvedValue(client), createMainStageClient: vi.fn() }) } };
    const bridge = await connectMeet(sdk, "123456", "https://askone.org", false);
    expect(bridge.joinedActivity).toBe(true); expect(bridge.hostOpened).toBe(false);
  });
  it("never asks the main stage why it opened, and ends a Meet activity only when Meet confirms", async () => {
    const client = { getActivityStartingState: vi.fn().mockResolvedValue({}), startActivity: vi.fn(),
      getFrameOpenReason: vi.fn(), endActivity: vi.fn().mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error("not the initiator")) };
    const sdk: MeetSdk = { addon: { createAddonSession: vi.fn().mockResolvedValue({ createSidePanelClient: vi.fn(), createMainStageClient: vi.fn().mockResolvedValue(client) }) } };
    const bridge = await connectMeet(sdk, "123456", "https://askone.org", true);
    expect(client.getFrameOpenReason).not.toHaveBeenCalled(); expect(bridge.joinedActivity).toBe(false);
    expect(await bridge.stop()).toBe(true);
    expect(await bridge.stop()).toBe(false);
  });
  it("Zoom sharing survives a refused invitation, so the shared wall never keeps the presenter's controls", async () => {
    const host: ZoomSdk = { config: vi.fn().mockResolvedValue({ unsupportedApis: [] }),
      shareApp: vi.fn().mockResolvedValue({}), sendAppInvitationToAllParticipants: vi.fn().mockRejectedValue(new Error("no invite permission")),
      sendMessage: vi.fn().mockResolvedValue({}), onMessage: vi.fn(), removeEventListener: vi.fn() };
    let hostHandler: (event: { payload: unknown }) => void = () => {};
    vi.mocked(host.onMessage).mockImplementation(handler => { hostHandler = handler; });
    const presenter = await connectZoom(host);
    presenter.listen(vi.fn(), vi.fn());
    await expect(presenter.start("ABC123")).resolves.toBeUndefined();
    expect(host.shareApp).toHaveBeenCalledWith({ action: "start" });
    expect(host.sendAppInvitationToAllParticipants).toHaveBeenCalledOnce();
    // The wall is shared, so a late joiner asking for the code still gets it.
    hostHandler({ payload: { type: "askone:request", requestId: crypto.randomUUID() } });
    expect(vi.mocked(host.sendMessage).mock.calls.at(-1)?.[0].payload).toMatchObject({ type: "askone:room", state: '{"version":1,"code":"ABC123"}' });
  });

  it("Zoom late join asks for a code, accepts only its reply once and removes its listener", async () => {
    let hostHandler: (event: { payload: unknown }) => void = () => {};
    let guestHandler: (event: { payload: unknown }) => void = () => {};
    const makeSdk = (): ZoomSdk => ({ config: vi.fn().mockResolvedValue({ unsupportedApis: [] }),
      shareApp: vi.fn().mockResolvedValue({}), sendAppInvitationToAllParticipants: vi.fn().mockResolvedValue({}),
      sendMessage: vi.fn().mockResolvedValue({}), onMessage: vi.fn(), removeEventListener: vi.fn() });
    const host = makeSdk(), guest = makeSdk();
    vi.mocked(host.onMessage).mockImplementation(handler => { hostHandler = handler; });
    vi.mocked(guest.onMessage).mockImplementation(handler => { guestHandler = handler; });
    vi.mocked(host.sendMessage).mockImplementation(async ({ payload }) => { guestHandler({ payload }); });
    vi.mocked(guest.sendMessage).mockImplementation(async ({ payload }) => { hostHandler({ payload }); });
    const presenter = await connectZoom(host), attendee = await connectZoom(guest);
    const received = vi.fn(), error = vi.fn();
    presenter.listen(vi.fn(), error);
    await presenter.start("ABC123");
    const stop = attendee.listen(received, error);
    expect(host.config).toHaveBeenCalledWith({ version: "0.16", capabilities: [...ZOOM_CAPABILITIES] });
    expect(host.shareApp).toHaveBeenCalledWith({ action: "start" });
    expect(host.config).toHaveBeenCalledTimes(2); // rebind after room -> wall navigation
    expect(host.sendAppInvitationToAllParticipants).toHaveBeenCalledOnce();
    expect(received).toHaveBeenCalledExactlyOnceWith("ABC123");
    const reply = vi.mocked(host.sendMessage).mock.calls.at(-1)![0].payload;
    guestHandler({ payload: reply }); // replay cannot redirect someone who is typing
    guestHandler({ payload: { ...reply, requestId: crypto.randomUUID(), state: '{"version":1,"code":"XYZ123"}' } });
    expect(received).toHaveBeenCalledOnce();
    stop(); expect(guest.removeEventListener).toHaveBeenCalledWith("onMessage", guestHandler);
    expect(error).not.toHaveBeenCalled();
  });
  it("stops a Zoom share with the approved shareApp capability and reports whether Zoom confirmed it (L2)", async () => {
    const host: ZoomSdk = { config: vi.fn().mockResolvedValue({ unsupportedApis: [] }),
      shareApp: vi.fn().mockResolvedValue({}), sendAppInvitationToAllParticipants: vi.fn().mockResolvedValue({}),
      sendMessage: vi.fn().mockResolvedValue({}), onMessage: vi.fn(), removeEventListener: vi.fn() };
    let hostHandler: (event: { payload: unknown }) => void = () => {};
    vi.mocked(host.onMessage).mockImplementation(next => { hostHandler = next; });
    const presenter = await connectZoom(host);
    presenter.listen(vi.fn(), vi.fn());
    await presenter.start("ABC123");
    // A refused stop is reported, never swallowed: the share may still be live,
    // so the panel must not navigate onto private screens (review round 1).
    vi.mocked(host.shareApp).mockRejectedValueOnce(new Error("could not stop"));
    await expect(presenter.stop()).resolves.toBe(false);
    hostHandler({ payload: { type: "askone:request", requestId: crypto.randomUUID() } });
    expect(vi.mocked(host.sendMessage).mock.calls.at(-1)?.[0].payload).toMatchObject({ type: "askone:room" });
    await expect(presenter.stop()).resolves.toBe(true);
    expect(host.shareApp).toHaveBeenLastCalledWith({ action: "stop" });
    // No capability was added for it: the configured list is unchanged.
    expect([...ZOOM_CAPABILITIES]).toEqual(["shareApp", "sendAppInvitationToAllParticipants", "sendMessage", "onMessage"]);
    // A late joiner is no longer told this panel is presenting.
    vi.mocked(host.sendMessage).mockClear();
    hostHandler({ payload: { type: "askone:request", requestId: crypto.randomUUID() } });
    expect(host.sendMessage).not.toHaveBeenCalled();
  });

  it("keeps an invited attendee's marker through question navigation, and nothing else (L2)", () => {
    expect(embedBase("zoom", "ABC123", { via: "invite" })).toBe("/embed/zoom?code=ABC123&via=invite");
    expect(embedBase("zoom", "ABC123", { via: "something-else" })).toBe("/embed/zoom?code=ABC123");
  });
});
