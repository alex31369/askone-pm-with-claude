import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
const mock = vi.hoisted(() => ({ origin: vi.fn(), current: vi.fn(), limit: vi.fn(), from: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/request", () => ({ assertSameOrigin: mock.origin }));
vi.mock("@/lib/rooms", () => ({ currentWorkspace: mock.current }));
vi.mock("@/lib/rate-limit", () => ({ rateLimit: mock.limit }));
vi.mock("@/lib/db", () => ({ db: () => ({ from: mock.from }) }));
vi.mock("@/lib/env", () => ({ env: () => ({ API_TOKEN_PEPPER: "unit-pepper".repeat(4) }) }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
import { createToken, loadApiTokens, revokeToken } from "@/app/token-actions";
const workspace = { id: randomUUID(), kind: "organization", clerk_org_id: "org-a" };
const caller = { userId: "user-a", orgId: "org-a", orgRole: "org:admin" };
const insert = vi.fn();
const form = () => { const value = new FormData(); value.set("id", randomUUID()); value.set("name", "FAQ"); value.set("scopes", "rooms:read"); value.append("scopes", "rooms:write"); return value; };
beforeEach(() => {
  vi.clearAllMocks(); mock.origin.mockResolvedValue(undefined); mock.limit.mockResolvedValue(null);
  mock.current.mockResolvedValue({ workspace, caller }); mock.from.mockReturnValue({ insert }); insert.mockResolvedValue({ error: null });
});
describe("token management actions", () => {
  it("loads only safe summaries after rechecking token:manage", async () => {
    const summary = { id: randomUUID(), name: "FAQ", kid: "kid-safe", scopes: ["rooms:read"], created_at: "2026-09-20T10:00:00Z", last_used_at: null, revoked_at: null };
    const order = vi.fn().mockResolvedValue({ data: [summary], error: null });
    const is = vi.fn(() => ({ order }));
    const eq = vi.fn(() => ({ is }));
    mock.from.mockReturnValue({ insert, select: () => ({ eq }) });
    expect(await loadApiTokens()).toEqual({ tokens: [summary] });
    expect(mock.origin).not.toHaveBeenCalled();
    expect(mock.limit).not.toHaveBeenCalled();
  });

  it("checks Origin and the exact token permission before mutation", async () => {
    mock.origin.mockRejectedValue(new Error("cross origin"));
    expect((await createToken(form())).error).toBeTruthy(); expect(mock.current).not.toHaveBeenCalled();
    mock.origin.mockResolvedValue(undefined);
    for (const identity of [{ ...caller, orgId: "org-b" }, { ...caller, orgRole: "org:moderator" }]) {
      mock.current.mockResolvedValue({ workspace, caller: identity });
      expect((await createToken(form())).error).toBeTruthy(); expect((await revokeToken(form())).error).toBeTruthy();
      expect((await loadApiTokens()).error).toBeTruthy();
    }
    expect(mock.from).not.toHaveBeenCalled(); expect(mock.limit).not.toHaveBeenCalled();
  });
  it("returns plaintext only from mint and stores no secret or Clerk id", async () => {
    const result = await createToken(form());
    expect(result.plaintext).toMatch(/^ask_/);
    const stored = insert.mock.calls[0][0];
    expect(Object.keys(stored).sort()).toEqual(["hash", "id", "kid", "name", "scopes", "workspace_id"]);
    expect(JSON.stringify(stored)).not.toContain(result.plaintext!);
    expect(stored.scopes).toEqual(["rooms:read", "rooms:write"]);
    expect(mock.limit).toHaveBeenCalledWith(workspace.id, caller.userId, "tokens", 10);
  });
  it("refuses unsupported scopes before insert and returns structured throttling", async () => {
    const input = form(); input.append("scopes", "questions:moderate");
    expect((await createToken(input)).error).toBeTruthy(); expect(insert).not.toHaveBeenCalled();
    mock.limit.mockResolvedValue({ error: "Wait", retryAfter: 20 });
    expect(await createToken(form())).toEqual({ error: "Wait", retryAfter: 20 }); expect(insert).not.toHaveBeenCalled();
  });
});
