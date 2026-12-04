import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { NotAllowed, requireWorkspaceAccess, type Caller, type WorkspaceRef } from "@/lib/authz";
import { REASON_TO_SKIP, SERVER, dropWorkspaces, makeRoom, makeWorkspace } from "./support/project";

/* Cross-tenant, on real rows (required for every feature that
   touches data). Two hosts, two workspaces, one room each: the path a route
   takes is resolve-then-check, and this walks it with the wrong caller.

   What it fakes: the Clerk session. A `Caller` here is what the verifier would
   have returned — the seam is `src/lib/session.ts`. */

describe.skipIf(REASON_TO_SKIP)("two hosts", () => {
  const workspaces: string[] = [];
  let hostA: Caller;
  let hostB: Caller;
  let workspaceA: WorkspaceRef;
  let roomA: { id: string; code: string };

  beforeAll(async () => {
    const a = await makeWorkspace();
    const b = await makeWorkspace();
    workspaces.push(a.id, b.id);

    hostA = { userId: "user_test_a", orgId: a.clerkOrgId, orgRole: "org:admin" };
    hostB = { userId: "user_test_b", orgId: b.clerkOrgId, orgRole: "org:admin" };

    roomA = await makeRoom(a.id, { name: "A's room" });
    await makeRoom(b.id, { name: "B's room" });

    const { data } = await SERVER.from("workspaces")
      .select("id, kind, clerk_org_id")
      .eq("id", a.id)
      .single();
    workspaceA = data!;
  });

  afterAll(async () => {
    await dropWorkspaces(workspaces);
  });

  it("each sees only their own rooms", async () => {
    for (const [workspaceId, expected] of [
      [workspaces[0], "A's room"],
      [workspaces[1], "B's room"],
    ] as const) {
      const { data } = await SERVER.from("rooms").select("name").eq("workspace_id", workspaceId);
      expect(data?.map((r) => r.name)).toEqual([expected]);
    }
  });

  it("refuses host B the room they resolved from host A's code", async () => {
    // Exactly what `closeRoom` does: resolve the room from its public id, find
    // the workspace that owns it, then check membership of *that* workspace.
    const { data: room } = await SERVER.from("rooms")
      .select("id, workspace_id")
      .eq("code", roomA.code)
      .single();
    expect(room!.workspace_id).toBe(workspaceA.id);

    expect(() => requireWorkspaceAccess(workspaceA, hostB, "room:manage")).toThrow(NotAllowed);
    expect(requireWorkspaceAccess(workspaceA, hostA, "room:manage")).toBe("admin");
  });

  it("refuses a signed-in stranger and a caller with no session at all", () => {
    const stranger: Caller = { userId: "user_test_stranger", orgId: "org_test_other", orgRole: "org:admin" };
    expect(() => requireWorkspaceAccess(workspaceA, stranger, "room:manage")).toThrow(NotAllowed);
    expect(() => requireWorkspaceAccess(workspaceA, null, "room:manage")).toThrow(NotAllowed);
  });

  it("refuses a caller whose active organization is unrelated to the owner", () => {
    const withOrg: Caller = { userId: hostB.userId, orgId: "org_other", orgRole: "org:admin" };
    expect(() => requireWorkspaceAccess(workspaceA, withOrg, "room:manage")).toThrow(NotAllowed);
  });

  it("refuses a member of the right organization who holds no mapped role", () => {
    const stranded: Caller = { ...hostA, orgRole: "org:member" };
    expect(() => requireWorkspaceAccess(workspaceA, stranded, "room:read")).toThrow(NotAllowed);
  });
});

/* The same walk, one workspace kind further on: two organizations, a moderator
   in each. A moderator sees the rooms of *its* organization
   and no others, so this is that sentence with real rows behind it. */
describe.skipIf(REASON_TO_SKIP)("two organizations", () => {
  const workspaces: string[] = [];
  let orgA: WorkspaceRef;
  let orgB: WorkspaceRef;
  let moderatorA: Caller;
  let adminA: Caller;

  beforeAll(async () => {
    const a = await makeWorkspace();
    const b = await makeWorkspace();
    workspaces.push(a.id, b.id);

    await makeRoom(a.id, { name: "A's all-hands", moderated: true });
    await makeRoom(b.id, { name: "B's all-hands", moderated: true });

    const rows = await SERVER.from("workspaces")
      .select("id, kind, clerk_org_id")
      .in("id", [a.id, b.id]);
    orgA = rows.data!.find((w) => w.id === a.id)!;
    orgB = rows.data!.find((w) => w.id === b.id)!;

    moderatorA = { userId: "user_test_mod_a", orgId: a.clerkOrgId, orgRole: "org:moderator" };
    adminA = { userId: "user_test_admin_a", orgId: a.clerkOrgId, orgRole: "org:admin" };
  });

  afterAll(async () => {
    await dropWorkspaces(workspaces);
  });

  it("lets a moderator read and moderate its own organization's rooms", () => {
    expect(requireWorkspaceAccess(orgA, moderatorA, "room:read")).toBe("moderator");
    expect(requireWorkspaceAccess(orgA, moderatorA, "question:moderate")).toBe("moderator");
    expect(requireWorkspaceAccess(orgA, moderatorA, "participant:ban")).toBe("moderator");
  });

  it("refuses a moderator every capability in the other organization", () => {
    for (const permission of ["room:read", "question:moderate", "participant:ban"] as const) {
      expect(() => requireWorkspaceAccess(orgB, moderatorA, permission)).toThrow(NotAllowed);
    }
  });

  it("refuses a moderator the controls that open and close rooms in its own", () => {
    expect(() => requireWorkspaceAccess(orgA, moderatorA, "room:manage")).toThrow(NotAllowed);
    expect(() => requireWorkspaceAccess(orgA, moderatorA, "billing:manage")).toThrow(NotAllowed);
  });

  it("gives an administrator the moderator's capabilities and the rest", () => {
    for (const permission of [
      "room:read",
      "question:moderate",
      "participant:ban",
      "room:manage",
      "billing:manage",
    ] as const) {
      expect(requireWorkspaceAccess(orgA, adminA, permission)).toBe("admin");
    }
  });

  it("scopes each organization's rooms to its own workspace", async () => {
    for (const [workspace, expected] of [
      [orgA, "A's all-hands"],
      [orgB, "B's all-hands"],
    ] as const) {
      const { data } = await SERVER.from("rooms").select("name").eq("workspace_id", workspace.id);
      expect(data?.map((r) => r.name)).toEqual([expected]);
    }
  });
});
