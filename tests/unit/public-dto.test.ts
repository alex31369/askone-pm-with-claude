import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { publicRoom, type Room } from "@/lib/rooms";

const room: Room = {
  id: "private-id", description: "HOST-ONLY-CANARY", waiting: 42,
  code: "ABC123", name: "Room", status: "open", here: 1, cap: 100,
  questionCount: 1, answered: 0, moderated: true, openFor: "1m", closedOn: null,
  createdAt: "2026-09-16T10:00:00Z", openedAt: "2026-09-16T11:00:00Z",
  startsAt: null, startsTz: null, closedAt: null, purgeNote: null, joinedTotal: 3,
};

describe("anonymous room serialization", () => {
  it("allowlists public fields and removes host description, internal IDs and moderation totals", () => {
    expect(publicRoom(room)).toEqual({
      code: "ABC123", name: "Room", status: "open", here: 1, cap: 100,
      questionCount: 1, moderated: true, openFor: "1m", closedOn: null,
      startsAt: null, startsTz: null,
    });
  });

  it("keeps a prepared room's schedule without advertising participant state or a stamped cap", () => {
    expect(publicRoom({
      ...room, status: "prepared", openedAt: null,
      startsAt: "2026-09-17T16:00:00Z", startsTz: "Europe/Warsaw",
    })).toEqual({
      code: "ABC123", name: "Room", status: "prepared", here: 0, cap: null,
      questionCount: 0, moderated: true, openFor: null, closedOn: null,
      startsAt: "2026-09-17T16:00:00Z", startsTz: "Europe/Warsaw",
    });
  });

  it("rejects an unexpected runtime status rather than exposing an invented lifecycle", () => {
    expect(() => publicRoom({ ...room, status: "future" } as unknown as Room))
      .toThrow("invalid_room_status");
  });
});
