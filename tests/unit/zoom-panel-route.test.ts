import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

const state = vi.hoisted(() => ({ host: vi.fn(), panel: vi.fn(), open: vi.fn(), retained: vi.fn(), publicView: vi.fn(), meetClient: vi.fn(),
  panelProps: vi.fn(), controlsProps: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({
  notFound: () => { throw new Error("not-found"); }, redirect: (path: string) => { throw new Error(`redirect:${path}`); },
}));
vi.mock("@/lib/zoom-host", () => ({
  currentZoomHost: state.host, zoomHostPanel: state.panel, zoomHostSurveys: async () => [], zoomOpenRoom: state.open, zoomRetainedRoomCount: state.retained,
  ZoomHostRequired: class extends Error {}, ZoomResourceNotFound: class extends Error {},
}));
vi.mock("@/lib/rooms", () => ({ roomView: state.publicView }));
vi.mock("@/lib/request", () => ({ requestOrigin: async () => "https://askone.test" }));
vi.mock("@/lib/google-sign-in", () => ({ meetSignInClientId: state.meetClient }));
vi.mock("@/components/screens/MeetStartPanel", () => ({ MeetStartPanel: ({ clientId }: { clientId: string }) => `meet-sign-in:${clientId}` }));
vi.mock("@/components/screens/EmbedSession", () => ({ EmbedControls: (props: { vendor: string }) => { state.controlsProps(props); return `picker-${props.vendor}`; } }));
vi.mock("@/components/screens/ZoomHostPanel", () => ({
  ZoomStartPanel: () => "anonymous-start", ZoomHostPanel: (props: unknown) => { state.panelProps(props); return "private-waiting-panel"; },
}));
vi.mock("@/components/screens/RoomPage", () => ({ RoomPage: () => "public-audience" }));

import EmbedRoom from "@/app/embed/[vendor]/page";
import { embedStartPath } from "@/lib/embed";
import { ZoomHostRequired, ZoomResourceNotFound } from "@/lib/zoom-host";

// Real route branching and code normalization; fake service DTOs and presentational
// components. The ownership service, cookie and data isolation are tested separately.
const render = async (vendor: string, query: Record<string, string | string[]> = {}) =>
  renderToStaticMarkup(await EmbedRoom({ params: Promise.resolve({ vendor }), searchParams: Promise.resolve(query) }));
beforeEach(() => {
  for (const fn of Object.values(state)) fn.mockReset();
  state.host.mockResolvedValue(null); state.open.mockResolvedValue(null); state.retained.mockResolvedValue(0); state.meetClient.mockReturnValue(null);
  state.publicView.mockResolvedValue({ room: { code: "ABC234" } });
});

describe("the Zoom panel's credential boundary", () => {
  it("keeps guests and disabled Zoom on the legacy picker", async () => {
    expect(await render("zoom")).toBe("picker-zoom");
    expect(state.open).not.toHaveBeenCalled(); expect(state.publicView).not.toHaveBeenCalled();
  });
  it("offers anonymous Start only after a verified Zoom host", async () => {
    state.host.mockResolvedValue({ userHash: "private" });
    expect(await render("zoom", { choose: "1" })).toBe("anonymous-start");
    expect(state.open).toHaveBeenCalledOnce(); expect(state.publicView).not.toHaveBeenCalled();
    expect(state.retained).toHaveBeenCalledOnce();
  });
  it("keeps Meet on the picker while Google sign-in is not configured, and offers sign-in once it is", async () => {
    expect(await render("meet")).toBe("picker-meet");
    state.meetClient.mockReturnValue("123-askone.apps.googleusercontent.com");
    // The panel is handed the public client ID Google's script needs.
    expect(await render("meet")).toBe("meet-sign-in:123-askone.apps.googleusercontent.com");
    // Never on Zoom, whatever is configured.
    expect(await render("zoom")).toBe("picker-zoom");
    // Change room: the picker, not sign-in.
    expect(await render("meet", { choose: "1" })).toBe("picker-meet");
    expect(state.open).not.toHaveBeenCalled();
  });
  it("gives a signed-in Meet host the same start and private panels as Zoom", async () => {
    state.host.mockResolvedValue({ userHash: "private" });
    expect(await render("meet")).toBe("anonymous-start");
    state.panel.mockResolvedValue({});
    expect(await render("meet", { code: "ABC234" })).toBe("private-waiting-panel");
  });
  it.each(["meet", "zoom"])("never gives an attendee the %s meeting carried in host controls, whatever their browser holds", async vendor => {
    state.panel.mockResolvedValue({});
    expect(await render(vendor, { code: "ABC234", via: "invite" })).toContain("public-audience");
    expect(state.panel).not.toHaveBeenCalled();
  });
  it("shows a Meet attendee without a host credential the public room", async () => {
    state.panel.mockRejectedValue(new ZoomHostRequired());
    expect(await render("meet", { code: "ABC234" })).toContain("public-audience");
  });
  it("renders the private panel only when the code's ownership resolves", async () => {
    state.panel.mockResolvedValue({});
    expect(await render("zoom", { code: "abc234" })).toBe("private-waiting-panel");
    expect(state.panel).toHaveBeenCalledExactlyOnceWith("ABC234"); expect(state.publicView).not.toHaveBeenCalled();
    // The origin the panel prints its join, projector and legal addresses
    // from: this request's own, the address a person can type (2026-10-06).
    expect(state.panelProps).toHaveBeenCalledWith(expect.objectContaining({ origin: "https://askone.test", vendor: "zoom" }));
  });
  it.each([ZoomHostRequired, ZoomResourceNotFound])("lets an attendee use a public code when %s refuses private access", async ErrorClass => {
    state.panel.mockRejectedValue(new ErrorClass());
    const html = await render("zoom", { code: "ABC234" });
    expect(html).toContain("public-audience"); expect(html).not.toContain("private-waiting-panel");
    expect(state.publicView).toHaveBeenCalledOnce();
  });
  it("does not turn a private database failure into an audience fallback", async () => {
    state.panel.mockRejectedValue(new Error("database unavailable"));
    await expect(render("zoom", { code: "ABC234" })).rejects.toThrow("database unavailable");
    expect(state.publicView).not.toHaveBeenCalled();
  });
  it("drops malformed installation codes into the picker and 404s missing public rooms", async () => {
    await expect(render("zoom", { code: "oauth-secret" })).rejects.toThrow("redirect:/embed/zoom?picker=1");
    expect(state.panel).not.toHaveBeenCalled();
    state.panel.mockRejectedValue(new ZoomResourceNotFound()); state.publicView.mockResolvedValue(null);
    await expect(render("zoom", { code: "ABC234" })).rejects.toThrow("not-found");
  });
});

describe("a room the panel shows without host controls, and the way back to start", () => {
  // Owner, 2026-10-07, in Zoom: the panel opened on a closed room with no host
  // controls and no obvious way back. Every route here into the audience view
  // is one this browser cannot show as the room's host.
  const routes: Array<[string, () => void, Record<string, string>]> = [
    ["no host credential (lapsed, or never issued)", () => state.panel.mockRejectedValue(new ZoomHostRequired()), {}],
    ["another host's credential, or a member's organization room", () => state.panel.mockRejectedValue(new ZoomResourceNotFound()), {}],
    ["an attendee the call carried in", () => state.panel.mockResolvedValue({}), { via: "invite" }],
  ];
  it.each(["zoom", "meet"].flatMap(vendor => routes.map(([name, arrange, query]) => [vendor, name, arrange, query] as const)))(
    "%s, %s: tells the toolbar whether the room is closed", async (vendor, _name, arrange, query) => {
      arrange();
      for (const status of ["open", "closed"] as const) {
        state.controlsProps.mockClear();
        state.publicView.mockResolvedValue({ room: { code: "ABC234", status } });
        expect(await render(vendor, { code: "ABC234", ...query })).toContain("public-audience");
        expect(state.controlsProps).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ vendor, code: "ABC234", closed: status === "closed" }));
      }
    });

  // The destination, rendered through this page rather than assumed.
  const destination = (vendor: "zoom" | "meet") => {
    const url = new URL(embedStartPath(vendor, "sdk-token"), "https://askone.test");
    return render(vendor, Object.fromEntries(url.searchParams));
  };
  it("leads a Zoom host to Start, and anyone else in Zoom to the picker, the only start screen without Zoom's context", async () => {
    state.host.mockResolvedValue({ userHash: "private" });
    expect(await destination("zoom")).toBe("anonymous-start");
    state.host.mockResolvedValue(null);
    expect(await destination("zoom")).toBe("picker-zoom");
  });
  it("leads a signed-out Meet user to Google sign-in, which choose=1 would have hidden, and a signed-in one to Start", async () => {
    state.meetClient.mockReturnValue("123-askone.apps.googleusercontent.com");
    expect(await destination("meet")).toBe("meet-sign-in:123-askone.apps.googleusercontent.com");
    // The old Change room address shows the picker instead: why Meet does not use it.
    expect(await render("meet", { choose: "1" })).toBe("picker-meet");
    state.host.mockResolvedValue({ userHash: "private" });
    expect(await destination("meet")).toBe("anonymous-start");
  });
});
