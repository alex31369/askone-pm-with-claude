import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ caller: vi.fn(), member: vi.fn(), ticket: vi.fn(), preview: vi.fn(), confirmation: vi.fn(), signIn: vi.fn(), signUp: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/session", () => ({ currentCaller: state.caller }));
vi.mock("@/lib/rooms", () => ({ currentWorkspace: state.member }));
vi.mock("@/lib/zoom-keep-cookie", () => ({ readZoomKeepTicket: state.ticket }));
vi.mock("@/lib/zoom-keep", () => ({ previewZoomKeep: state.preview,
  ZoomKeepSignInRequired: class extends Error {}, ZoomKeepUnavailable: class extends Error {},
}));
vi.mock("@/components/screens/ZoomKeep", () => ({ KeepAccount: () => null, KeepConfirmation: state.confirmation }));
vi.mock("next/navigation", () => ({ redirect: (url: string) => { throw new Error(`redirect:${url}`); }, useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("@clerk/nextjs", () => ({ SignIn: state.signIn, SignUp: state.signUp }));

import KeepPage from "@/app/keep/page";
import SignInPage from "@/app/sign-in/[[...sign-in]]/page";
import SignUpPage from "@/app/sign-up/[[...sign-up]]/page";
import { NotAllowed } from "@/lib/authz";
import { ZoomKeepUnavailable } from "@/lib/zoom-keep";

// Real member page rendering; fake verified caller/authorized preview, Clerk
// widgets and cookie reader. Source/target authorization is exercised separately.
beforeEach(() => {
  for (const fn of Object.values(state)) fn.mockReset();
  state.caller.mockResolvedValue({ userId: "member" });
  state.member.mockResolvedValue({ workspace: { id: "reviewed-target" }, view: { plan: "Free" } });
  state.ticket.mockResolvedValue("bearer-only-on-server");
  state.preview.mockResolvedValue({ roomCount: 2, rooms: [
    { code: "ABC234", name: "Q&A, 14:05", questionCount: 3 },
    { code: "CDE234", name: "<script>room</script>", questionCount: 1 },
  ], openRoomCode: "ABC234", willCloseOpenRoom: true });
  state.confirmation.mockImplementation(() => createElement("button", null, "Keep"));
  state.signIn.mockImplementation(() => null); state.signUp.mockImplementation(() => null);
});

describe("the member keep review", () => {
  it("strips sign-in redirects of bearer credentials before reading the keep cookie", async () => {
    state.caller.mockResolvedValue(null);
    await expect(KeepPage()).rejects.toThrow("redirect:/sign-up?redirect_url=%2Fkeep");
    expect(state.ticket).not.toHaveBeenCalled(); expect(state.preview).not.toHaveBeenCalled();
  });
  it("lists room names and all question counts, escapes text and gives the client only a preview/reviewed target", async () => {
    const html = renderToStaticMarkup(await KeepPage());
    expect(html).toContain("Q&amp;A, 14:05"); expect(html).toContain("&lt;script&gt;room&lt;/script&gt;");
    expect(html.replace(/<[^>]+>/g, "")).toContain("3 questions");
    expect(html.replace(/<[^>]+>/g, "")).toContain("1 question");
    const props = state.confirmation.mock.calls[0][0];
    expect(props).toEqual({ workspaceId: "reviewed-target", preview: await state.preview.mock.results[0].value });
    expect(JSON.stringify(props)).not.toContain("bearer-only-on-server");
    expect(html).not.toContain("bearer-only-on-server");
  });
  it.each([new ZoomKeepUnavailable(), new NotAllowed("room:manage")])("offers no source data or confirmation after an unavailable/unauthorized preview", async error => {
    state.preview.mockRejectedValue(error);
    const html = renderToStaticMarkup(await KeepPage());
    expect(html).not.toContain("Q&amp;A, 14:05"); expect(state.confirmation).not.toHaveBeenCalled();
  });
});

describe("Clerk's keep return path", () => {
  it("keeps both sign-in and its sign-up choice on the clean keep page", async () => {
    renderToStaticMarkup(await SignInPage({ searchParams: Promise.resolve({ redirect_url: "/keep" }) }));
    expect(state.signIn.mock.calls[0][0]).toEqual({ forceRedirectUrl: "/keep", signUpForceRedirectUrl: "/keep" });
    renderToStaticMarkup(await SignUpPage({ searchParams: Promise.resolve({ redirect_url: "/keep" }) }));
    expect(state.signUp.mock.calls[0][0]).toEqual({ forceRedirectUrl: "/keep", signInForceRedirectUrl: "/keep" });
  });
  it("does not turn arbitrary redirect input into an application-supplied forced destination", async () => {
    const searchParams = Promise.resolve({ redirect_url: "https://attacker.test/keep?t=bearer" });
    renderToStaticMarkup(await SignInPage({ searchParams })); renderToStaticMarkup(await SignUpPage({ searchParams }));
    expect(state.signIn.mock.calls[0][0]).toEqual({}); expect(state.signUp.mock.calls[0][0]).toEqual({});
  });
});
