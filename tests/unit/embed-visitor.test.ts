import { beforeEach, describe, expect, it, vi } from "vitest";
import { stringifyCookie } from "next/dist/compiled/@edge-runtime/cookies";
const mocks = vi.hoisted(() => ({ jar: new Map<string, string>(), surface: "embed", set: vi.fn(), rpc: vi.fn(), origin: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({ headers: async () => new Headers({ "x-askone-surface": mocks.surface }),
  cookies: async () => ({ get: (name: string) => mocks.jar.has(name) ? { value: mocks.jar.get(name) } : undefined, set: mocks.set }) }));
vi.mock("@/lib/env", () => ({ env: () => ({ APP_URL: "http://localhost:3000", PARTICIPANT_COOKIE_SECRET: "test-secret".repeat(5) }) }));
vi.mock("@/lib/db", () => ({ db: () => ({ rpc: mocks.rpc }) }));
vi.mock("@/lib/request", () => ({ assertSameOrigin: mocks.origin }));
import { CookiesRequired, EMBED_VISITOR_COOKIE, prepareVisitor, requireVisitor, visitorTokenHash } from "@/lib/visitor";
import { VISITOR_COOKIE, hashVisitorSecret, readVisitorToken } from "@/lib/visitor-token";
import { POST } from "@/app/embed/visitor/route";

beforeEach(() => { vi.clearAllMocks(); mocks.jar.clear(); mocks.surface = "embed";
  mocks.origin.mockResolvedValue(undefined);
  mocks.rpc.mockResolvedValue({ data: { id: "participant", display_name: null }, error: null }); });

describe("one visitor mechanism, separate iframe jar", () => {
  it("serializes Secure, None, HttpOnly and Partitioned even on a local HTTP APP_URL", async () => {
    await prepareVisitor();
    const [name, value, options] = mocks.set.mock.calls[0];
    expect(name).toBe(EMBED_VISITOR_COOKIE);
    expect(options).toEqual({ httpOnly: true, sameSite: "none", secure: true, partitioned: true, path: "/embed", maxAge: 2592000 });
    const serialized = stringifyCookie({ name, value, ...options });
    for (const attribute of ["HttpOnly", "SameSite=none", "Secure", "Partitioned", "Path=/embed"]) expect(serialized).toContain(attribute);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
  it("requires a returned cookie, preserves the hash on retry, and ignores the first-party jar", async () => {
    await prepareVisitor();
    const token = mocks.set.mock.calls[0][1] as string;
    mocks.jar.set(VISITOR_COOKIE, token);
    await expect(requireVisitor("room-a")).rejects.toBeInstanceOf(CookiesRequired);
    mocks.jar.set(EMBED_VISITOR_COOKIE, token);
    const hash = hashVisitorSecret(readVisitorToken(token, "test-secret".repeat(5))!);
    expect(await visitorTokenHash()).toBe(hash);
    await requireVisitor("room-a"); await requireVisitor("room-b");
    expect(mocks.rpc.mock.calls.map(call => call[1])).toEqual([{ p_room_id: "room-a", p_token_hash: hash }, { p_room_id: "room-b", p_token_hash: hash }]);
    await prepareVisitor(); expect(mocks.set).toHaveBeenCalledOnce();
    mocks.surface = "web"; mocks.jar.delete(VISITOR_COOKIE);
    expect(await visitorTokenHash()).toBeNull();
    await expect(requireVisitor("room-a")).rejects.toBeInstanceOf(CookiesRequired);
  });
  it("rejects forged tokens without a database call", async () => {
    mocks.jar.set(EMBED_VISITOR_COOKIE, "forged");
    await expect(requireVisitor("room")).rejects.toBeInstanceOf(CookiesRequired);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
  it("bootstrap round trip returns a boolean, never admits, and rejects foreign/missing Origin", async () => {
    const post = (check = false) => POST(new Request(`https://askone.example/embed/visitor${check ? "?check=1" : ""}`, { method: "POST" }));
    expect(await (await post()).json()).toEqual({ ok: true });
    expect(await (await post(true)).json()).toEqual({ ready: false });
    mocks.jar.set(EMBED_VISITOR_COOKIE, mocks.set.mock.calls[0][1]);
    expect(await (await post(true)).json()).toEqual({ ready: true });
    expect(mocks.rpc).not.toHaveBeenCalled();
    mocks.origin.mockRejectedValue(new Error("foreign"));
    expect((await post()).status).toBe(403);
  });
});
