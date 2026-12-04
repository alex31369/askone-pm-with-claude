import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const state = vi.hoisted(() => ({
  origin: "https://askone.test", values: new Map<string, string>(),
  get: vi.fn(), set: vi.fn(), keep: vi.fn(), revalidate: vi.fn(), redirect: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({
  headers: async () => new Headers({ origin: state.origin, host: "askone.test" }),
  cookies: async () => ({ get: state.get, set: state.set }),
}));
vi.mock("next/cache", () => ({ revalidatePath: state.revalidate }));
vi.mock("next/navigation", () => ({ redirect: state.redirect }));
vi.mock("@/lib/env", () => ({ env: () => ({ APP_URL: "https://askone.test" }) }));
vi.mock("@/lib/zoom-keep", () => ({
  keepZoomRooms: state.keep,
  ZoomKeepUnavailable: class extends Error {}, ZoomKeepSignInRequired: class extends Error {}, ZoomKeepTargetChanged: class extends Error {},
}));

import { GET } from "@/app/keep/receive/route";
import { confirmZoomKeep } from "@/app/keep/actions";
import { NotAllowed } from "@/lib/authz";
import { CrossOrigin } from "@/lib/request";
import { mintZoomKeepTicket } from "@/lib/zoom-host-crypto";
import { ZOOM_KEEP_COOKIE } from "@/lib/zoom-keep-cookie";
import { ZoomKeepSignInRequired, ZoomKeepTargetChanged, ZoomKeepUnavailable } from "@/lib/zoom-keep";

// Real handoff, cookie reader and Origin check. Fake cookie store, Next redirect
// and already-authorized keep service; its Clerk/permission/SQL checks have
// separate unit/integration tests. No bearer is returned in a member redirect.
beforeEach(() => {
  state.origin = "https://askone.test"; state.values.clear();
  state.get.mockReset(); state.get.mockImplementation((key: string) => {
    const value = state.values.get(key); return value === undefined ? undefined : { value };
  });
  state.set.mockReset(); state.keep.mockReset(); state.revalidate.mockReset(); state.redirect.mockReset();
  state.keep.mockResolvedValue({ moved: 2, closedCode: "ABC234" });
  state.redirect.mockImplementation((path: string) => { throw new Error(`redirect:${path}`); });
});

describe("the keep ticket handoff", () => {
  it.each(["https://askone.test", "http://localhost:3000"])("strips the bearer and sets an essential top-level cookie on %s", base => {
    const ticket = mintZoomKeepTicket();
    const response = GET(new NextRequest(`${base}/keep/receive?t=${ticket}`));
    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe(`${base}/keep`);
    expect(response.headers.get("referrer-policy")).toBe("no-referrer");
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(response.cookies.get(ZOOM_KEEP_COOKIE)).toMatchObject({ name: ZOOM_KEEP_COOKIE, value: ticket,
      httpOnly: true, sameSite: "lax", secure: base.startsWith("https:"), path: "/keep", maxAge: 3600 });
    expect(state.keep).not.toHaveBeenCalled();
  });
  it.each(["", "?t=", "?t=forged", "?t=one&t=two"])("clears an invalid or ambiguous handoff %s without exposing it", query => {
    const response = GET(new NextRequest(`https://askone.test/keep/receive${query}`));
    expect(response.headers.get("location")).toBe("https://askone.test/keep");
    expect(response.cookies.get(ZOOM_KEEP_COOKIE)).toMatchObject({ value: "", maxAge: 0 });
    expect(state.keep).not.toHaveBeenCalled();
  });
});

describe("the explicit member confirmation", () => {
  const workspace = "4b69f76b-8872-47b9-8429-4b6f77fb2871";
  it("checks Origin before reading any credential or invoking a move", async () => {
    state.origin = "https://attacker.test";
    await expect(confirmZoomKeep(workspace)).rejects.toThrow(CrossOrigin);
    expect(state.get).not.toHaveBeenCalled(); expect(state.keep).not.toHaveBeenCalled();
  });
  it("does not substitute a Zoom host or visitor credential for the keep ticket", async () => {
    state.values.set("askone_zoom_host", "host-credential"); state.values.set("askone_visitor", "visitor-credential");
    expect(await confirmZoomKeep(workspace)).toHaveProperty("error");
    expect(state.get).toHaveBeenCalledExactlyOnceWith(ZOOM_KEEP_COOKIE);
    expect(state.keep).not.toHaveBeenCalled(); expect(state.set).not.toHaveBeenCalled();
  });
  it("binds the reviewed organization and reports success without a redirect or a rerendering cookie write", async () => {
    const ticket = mintZoomKeepTicket(); state.values.set(ZOOM_KEEP_COOKIE, ticket);
    expect(await confirmZoomKeep(workspace)).toEqual({ ok: true });
    expect(state.keep).toHaveBeenCalledExactlyOnceWith(ticket, workspace);
    expect(state.set).not.toHaveBeenCalled();
    expect(state.revalidate).toHaveBeenCalledExactlyOnceWith("/rooms");
    expect(state.redirect).not.toHaveBeenCalled();
  });
  it.each([ZoomKeepUnavailable, ZoomKeepSignInRequired, ZoomKeepTargetChanged, NotAllowed])("preserves a failed ticket for a fresh review when %s refuses the move", async ErrorClass => {
    state.values.set(ZOOM_KEEP_COOKIE, mintZoomKeepTicket()); state.keep.mockRejectedValue(new ErrorClass("room:manage"));
    expect(await confirmZoomKeep(workspace)).toHaveProperty("error");
    expect(state.set).not.toHaveBeenCalled(); expect(state.revalidate).not.toHaveBeenCalled(); expect(state.redirect).not.toHaveBeenCalled();
  });
  it("keeps unexpected database failures observable", async () => {
    state.values.set(ZOOM_KEEP_COOKIE, mintZoomKeepTicket()); state.keep.mockRejectedValue(new Error("database unavailable"));
    await expect(confirmZoomKeep(workspace)).rejects.toThrow("database unavailable");
    expect(state.set).not.toHaveBeenCalled(); expect(state.redirect).not.toHaveBeenCalled();
  });
});
