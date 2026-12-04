import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ view: vi.fn() }));
vi.mock("@/lib/rooms", () => ({ roomView: mocks.view }));
vi.mock("@/components/screens/RoomPage", () => ({ RoomPage: () => null }));
vi.mock("next/navigation", () => ({
  notFound: () => { throw new Error("not-found"); },
}));

import PublicRoomPage from "@/app/r/[code]/page";

const cursor = JSON.stringify({
  bucket: 1,
  pin: 1,
  score: -1,
  time: "123",
  id: "00000000-0000-4000-8000-000000000001",
});

beforeEach(() => {
  vi.clearAllMocks();
  mocks.view.mockResolvedValue({
    room: { code: "ABC123" },
    questions: [],
    survey: null,
    surveys: [],
    nextCursor: null,
    visitorName: null,
    banned: false,
    banExpiresAt: null,
    waitingOnModeration: 0,
    answeredCount: 3,
  });
});

describe("public room question view query", () => {
  const cases: { query: string | string[] | undefined; expected: "audience" | "answered" }[] = [
    { query: undefined, expected: "audience" },
    { query: "audience", expected: "audience" },
    { query: "answered", expected: "answered" },
    { query: "queue", expected: "audience" },
    { query: ["answered", "audience"], expected: "audience" },
  ];

  it.each(cases)("maps only the public answered value: $query", async ({ query, expected }) => {
    const page = await PublicRoomPage({
      params: Promise.resolve({ code: "ABC123" }),
      searchParams: Promise.resolve({ view: query, sort: "recent", cursor }),
    });
    expect(mocks.view).toHaveBeenCalledExactlyOnceWith("ABC123", { sort: "recent", cursor }, expected);
    expect(page.props).toMatchObject({ view: expected, answeredCount: 3, surveys: [], options: { sort: "recent", cursor } });
  });

  it.each(["audience", "answered"] as const)("discards the other public view's cursor before reading %s", async view => {
    const tagged = JSON.stringify({ ...JSON.parse(cursor), view: view === "audience" ? "answered" : "audience" });
    const page = await PublicRoomPage({
      params: Promise.resolve({ code: "ABC123" }),
      searchParams: Promise.resolve({ view, sort: "top", cursor: tagged }),
    });
    expect(mocks.view).toHaveBeenCalledExactlyOnceWith("ABC123", { sort: "top", cursor: null }, view);
    expect(page.props.options.cursor).toBeNull();
  });
});
