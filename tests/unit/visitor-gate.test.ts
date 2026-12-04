import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ read: undefined as string | undefined, issued: "", rpc: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({ headers: async () => new Headers(), cookies: async () => ({ get: () => mocks.read ? { value: mocks.read } : undefined,
  set: (_name: string, value: string) => { mocks.issued = value; } }) }));
vi.mock("@/lib/env", () => ({ env: () => ({ APP_URL: "https://askone.example", PARTICIPANT_COOKIE_SECRET: "test-cookie-secret".repeat(3) }) }));
vi.mock("@/lib/db", () => ({ db: () => ({ rpc: mocks.rpc }) }));
import { prepareVisitor, requireVisitor, CookiesRequired } from "@/lib/visitor";
beforeEach(() => { mocks.read = undefined; mocks.issued = ""; mocks.rpc.mockReset().mockResolvedValue({ data: { id: "participant", display_name: null }, error: null }); });
describe("server-side cookie gate", () => {
  it("never creates a participant or completes a write without a returned cookie", async () => {
    await expect(requireVisitor("room")).rejects.toBeInstanceOf(CookiesRequired);
    await prepareVisitor();
    expect(mocks.issued).toBeTruthy(); expect(mocks.rpc).not.toHaveBeenCalled();
    await expect(requireVisitor("room")).rejects.toBeInstanceOf(CookiesRequired);
    mocks.read = mocks.issued;
    expect((await requireVisitor("room")).id).toBe("participant");
    expect(mocks.rpc).toHaveBeenCalledOnce();
  });
  it("rejects a forged cookie before a database request", async () => {
    mocks.read = "forged"; await expect(requireVisitor("room")).rejects.toBeInstanceOf(CookiesRequired);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
});
