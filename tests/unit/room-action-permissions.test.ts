import { beforeEach, describe, expect, it, vi } from "vitest";

// Invoke the actual mutations and export routes through their real permission
// guards. Storage, session, Origin and rate-limit adapters are faked. The rate
// limit deliberately stops each accepted request immediately after its guard;
// this is a permission correspondence test, not an RPC or CSV test.
const mocks = vi.hoisted(() => ({
  access: vi.fn(), has: vi.fn(), resolve: vi.fn(), current: vi.fn(), caller: vi.fn(),
  limit: vi.fn(), rpc: vi.fn(), from: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/authz", async importOriginal => {
  const real = await importOriginal<typeof import("@/lib/authz")>();
  return {
    ...real,
    requireWorkspaceAccess: mocks.access.mockImplementation(real.requireWorkspaceAccess),
    hasPermission: mocks.has.mockImplementation(real.hasPermission),
  };
});
vi.mock("@/lib/rooms", () => ({ resolveRoom: mocks.resolve, resolveRoomById: mocks.resolve, currentWorkspace: mocks.current }));
vi.mock("@/lib/session", () => ({ currentCaller: mocks.caller }));
vi.mock("@/lib/db", () => ({ db: () => ({ rpc: mocks.rpc, from: mocks.from }) }));
vi.mock("@/lib/request", () => ({ assertSameOrigin: vi.fn() }));
vi.mock("@/lib/rate-limit", () => ({ rateLimit: mocks.limit }));
vi.mock("@/lib/close-email", () => ({ deliverCloseEmail: vi.fn(), recipientHash: () => "hash" }));
vi.mock("@/lib/visitor", () => ({
  requireVisitor: vi.fn(), prepareVisitor: vi.fn(), CookiesRequired: class extends Error {},
  ParticipantBanned: class extends Error {}, RoomFull: class extends Error {}, RoomNotOpen: class extends Error {},
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({
  notFound: () => { throw new Error("not-found"); },
  redirect: () => { throw new Error("redirect"); },
}));

import { duplicateRoom, closeRoom, deletePreparedRoom, openPreparedRoom, reopenRoom } from "@/app/actions";
import { GET as exportQa } from "@/app/rooms/[code]/export/route";
import { GET as exportSurveys } from "@/app/rooms/[code]/export/surveys/route";
import { ROOM_ACTIONS } from "@/components/screens/room-actions";

const room = { id: "00000000-0000-4000-8000-000000000001", code: "ABC123", status: "open" };
const workspace = { id: "workspace-a", kind: "organization", clerk_org_id: "org-a" };
const caller = { userId: "user-a", orgId: "org-a", orgRole: "org:admin" };
const limited = { error: "Wait", retryAfter: 12 };
function form() {
  const input = new FormData();
  input.set("roomId", room.id);
  return input;
}
function get(handler: typeof exportQa) {
  return handler(new Request(`https://askone.example/rooms/${room.code}/export`), {
    params: Promise.resolve({ code: room.code }),
  });
}
const mutations = {
  duplicate: () => duplicateRoom(form()),
  open: () => openPreparedRoom(form()),
  close: () => closeRoom(form()),
  reopen: () => reopenRoom({}, form()),
  delete: () => deletePreparedRoom(form()),
};
const exports = { "export-qa": () => get(exportQa), "export-surveys": () => get(exportSurveys) };

beforeEach(() => {
  vi.clearAllMocks();
  mocks.resolve.mockResolvedValue({ room, workspace });
  mocks.current.mockResolvedValue({ workspace, caller });
  mocks.caller.mockResolvedValue(caller);
  mocks.limit.mockResolvedValue(limited);
});

describe("the shared room action permission is the endpoint's actual guard", () => {
  it("covers every restricted entry and records the projector as a public read", () => {
    // Copying an already-public URL makes no server request. UI permission is covered by room-actions.test.
    expect(ROOM_ACTIONS.find(entry => entry.id === "export-answers-link")?.permission).toBe("room:manage");
    const restricted = ROOM_ACTIONS.filter(entry => entry.permission !== null && entry.id !== "export-answers-link").map(entry => entry.id);
    expect(restricted.sort()).toEqual([...Object.keys(mutations), ...Object.keys(exports)].sort());
    expect(ROOM_ACTIONS.filter(entry => entry.permission === null).map(entry => entry.id)).toEqual(["projector"]);
  });

  it.each(Object.entries(mutations))("%s calls the declared permission against the resolved owner", async (id, run) => {
    expect(await run()).toEqual(limited);
    const entry = ROOM_ACTIONS.find(action => action.id === id);
    expect(entry).toBeDefined();
    expect(mocks.access).toHaveBeenCalledExactlyOnceWith(workspace, caller, entry!.permission);
    expect(mocks.limit).toHaveBeenCalledExactlyOnceWith(workspace.id, caller.userId, "room", 30);
    expect(mocks.rpc).not.toHaveBeenCalled();
    expect(mocks.from).not.toHaveBeenCalled();
  });

  it.each(Object.entries(exports))("%s checks the declared permission before reading an export", async (id, run) => {
    const response = await run();
    expect(response.status).toBe(429);
    const entry = ROOM_ACTIONS.find(action => action.id === id);
    expect(entry).toBeDefined();
    expect(mocks.has).toHaveBeenCalledExactlyOnceWith(workspace, caller, entry!.permission);
    expect(mocks.limit).toHaveBeenCalledExactlyOnceWith(workspace.id, caller.userId, "export", 10);
    expect(mocks.rpc).not.toHaveBeenCalled();
    expect(mocks.from).not.toHaveBeenCalled();
  });
});
