import { beforeEach, describe, expect, it, vi } from "vitest";

// Real query parsing at the member route; room reads, verified session, QR,
// provider configuration and rendering are mocked. No anonymous bootstrap runs.
const mocks = vi.hoisted(() => ({ caller: vi.fn(), view: vi.fn() }));
vi.mock("@/lib/session", () => ({ currentCaller: mocks.caller }));
vi.mock("@/lib/rooms", () => ({ hostRoomView: mocks.view }));
vi.mock("@/lib/close-email", () => ({ recipientHash: () => "recipient" }));
vi.mock("@/lib/mail", () => ({ emailConfigured: () => false }));
vi.mock("@/lib/db", () => ({ db: () => { throw new Error("Unexpected receipt query"); } }));
vi.mock("@/lib/qr", () => ({ joinCode: async (url: string) => ({ url, path: "", size: 21, quiet: 4, png: "" }) }));
vi.mock("@/lib/request", () => ({ requestOrigin: async () => "https://askone.example" }));
vi.mock("@/components/screens/HostRoom", () => ({ HostRoom: () => null }));
vi.mock("next/navigation", () => ({
  notFound: () => { throw new Error("not-found"); },
  redirect: (path: string) => { throw new Error(`redirect:${path}`); },
}));
import HostRoomPage from "@/app/rooms/[code]/page";

const cursor = JSON.stringify({ bucket: 1, pin: 1, score: -1, time: "123", id: "00000000-0000-4000-8000-000000000001" });
beforeEach(() => {
  vi.clearAllMocks();
  mocks.caller.mockResolvedValue({ userId: "user-a", orgId: "org-a", orgRole: "org:moderator" });
  mocks.view.mockResolvedValue({ room: { code: "ABC123", status: "open" }, workspace: { canManage: false }, questions: [], surveys: [], report: null, nextCursor: null });
});

describe("member route view query", () => {
  it.each([
    { query: undefined, expected: "moderate" },
    { query: "audience", expected: "audience" },
    { query: "answered", expected: "answered" },
    { query: "other", expected: "moderate" },
    { query: ["audience", "moderate"], expected: "moderate" },
  ])("maps only a single audience value: $query", async ({ query, expected }) => {
    const page = await HostRoomPage({ params: Promise.resolve({ code: "ABC123" }), searchParams: Promise.resolve({ view: query, sort: "recent", cursor }) });
    expect(mocks.view).toHaveBeenCalledExactlyOnceWith("ABC123", { sort: "recent", cursor }, expected);
    expect(page.props).toMatchObject({ view: expected, options: { sort: "recent", cursor } });
  });

  it.each(["moderate", "audience", "answered"] as const)("discards the other view's cursor before reading %s", async view => {
    const fromView = view === "moderate" ? "audience" : "moderate";
    const tagged = JSON.stringify({ ...JSON.parse(cursor), view: fromView });
    const page = await HostRoomPage({ params: Promise.resolve({ code: "ABC123" }), searchParams: Promise.resolve({ view, sort: "top", cursor: tagged }) });
    expect(mocks.view).toHaveBeenCalledExactlyOnceWith("ABC123", { sort: "top", cursor: null }, view);
    expect(page.props).toMatchObject({ view, options: { sort: "top", cursor: null } });
  });

  it("keeps audience mode behind a verified member session", async () => {
    mocks.caller.mockResolvedValue(null);
    await expect(HostRoomPage({ params: Promise.resolve({ code: "ABC123" }), searchParams: Promise.resolve({ view: "audience" }) })).rejects.toThrow("redirect:/sign-in");
    expect(mocks.view).not.toHaveBeenCalled();
  });

  it("keeps missing and unauthorized room views at 404", async () => {
    mocks.view.mockResolvedValue(null);
    await expect(HostRoomPage({ params: Promise.resolve({ code: "ABC123" }), searchParams: Promise.resolve({ view: "audience" }) })).rejects.toThrow("not-found");
  });
});
