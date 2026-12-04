import { describe, expect, it } from "vitest";
import {
  NotAllowed,
  PERMISSIONS_BY_ROLE,
  hasPermission,
  requireWorkspaceAccess,
  roleInWorkspace,
  type Caller,
  type Permission,
  type WorkspaceRef,
} from "@/lib/authz";

/* The whole permission model, with no database and no Clerk under it.
   What this pins: a caller only ever holds a permission in
   the workspace that owns the thing, and the active-organization claim is not
   the owner.

   Member workspaces are organizations. Anonymous Zoom
   workspaces use a separate credential; no Clerk caller has a permission
   in them, even if an inconsistent object contains a matching org id. */

const org = (orgId: string): WorkspaceRef => ({
  id: `ws-${orgId}`,
  kind: "organization",
  clerk_org_id: orgId,
});

const caller = (over: Partial<Caller> = {}): Caller => ({
  userId: "user_a",
  orgId: "org_1",
  orgRole: "org:admin",
  ...over,
});

const ALL_PERMISSIONS: Permission[] = [
  "room:manage",
  "room:read",
  "question:moderate",
  "survey:manage",
  "participant:ban",
  "billing:manage",
  "token:manage",
];

describe("an administrator", () => {
  it("holds every permission there is, in their own organization", () => {
    for (const permission of ALL_PERMISSIONS) {
      expect(hasPermission(org("org_1"), caller(), permission), permission).toBe(true);
    }
    expect(roleInWorkspace(org("org_1"), caller())).toBe("admin");
  });

  it("holds nothing in an organization that is not the active one", () => {
    // The `org_id` claim is the caller's active organization, not the
    // owner of what they are looking at.
    for (const permission of ALL_PERMISSIONS) {
      expect(hasPermission(org("org_2"), caller(), permission), permission).toBe(false);
    }
    expect(() => requireWorkspaceAccess(org("org_2"), caller(), "room:manage")).toThrow(NotAllowed);
  });

  /* An administrator can do everything a moderator can, on top
     of their own capabilities. A containment check rather than a second list,
     so a permission added to `moderator` later cannot quietly become one an
     admin lacks. */
  it("can do everything a moderator can, and more", () => {
    for (const permission of PERMISSIONS_BY_ROLE.moderator) {
      expect(PERMISSIONS_BY_ROLE.admin).toContain(permission);
    }
    expect(PERMISSIONS_BY_ROLE.admin.length).toBeGreaterThan(PERMISSIONS_BY_ROLE.moderator.length);
  });
});

describe("a moderator", () => {
  const moderator = caller({ orgRole: "org:moderator" });

  it("reads the workspace's rooms, moderates them, manages surveys, and bans", () => {
    for (const permission of ["room:read", "question:moderate", "survey:manage", "participant:ban"] as const) {
      expect(hasPermission(org("org_1"), moderator, permission), permission).toBe(true);
    }
    expect(roleInWorkspace(org("org_1"), moderator)).toBe("moderator");
  });

  it("does not open, close, pay or mint tokens", () => {
    for (const permission of [
      "room:manage",
      "billing:manage",
      "token:manage",
    ] as const) {
      expect(hasPermission(org("org_1"), moderator, permission), permission).toBe(false);
    }
  });

  it("holds nothing in another organization", () => {
    for (const permission of PERMISSIONS_BY_ROLE.moderator) {
      expect(hasPermission(org("org_2"), moderator, permission), permission).toBe(false);
    }
  });
});

describe("everybody else", () => {
  it("grants no Clerk permission in an anonymous Zoom workspace, even with a forged matching organization", () => {
    for (const clerkOrgId of [null, "org_1"]) {
      const zoom = { id: "ws-zoom", kind: "zoom", clerk_org_id: clerkOrgId };
      expect(roleInWorkspace(zoom, caller())).toBeNull();
      for (const permission of ALL_PERMISSIONS) {
        expect(hasPermission(zoom, caller(), permission)).toBe(false);
        expect(() => requireWorkspaceAccess(zoom, caller(), permission)).toThrow(NotAllowed);
      }
    }
  });
  it("gives nobody at all nothing", () => {
    expect(roleInWorkspace(org("org_1"), null)).toBeNull();
    expect(() => requireWorkspaceAccess(org("org_1"), null, "room:read")).toThrow(NotAllowed);
  });

  it("gives a signed-in caller with no active organization nothing", () => {
    const adrift = caller({ orgId: null, orgRole: null });
    expect(roleInWorkspace(org("org_1"), adrift)).toBeNull();
  });

  /* A Clerk role string that is not in the map holds nothing at all — a new
     role in the dashboard is not a new capability until someone writes it into
     `authz.ts`. `org:member` is Clerk's default before the moderator role
     replaces it; `org:administrator` is a name the product does *not* use. */
  it("gives every unmapped Clerk role nothing, whatever it is called", () => {
    for (const role of [
      "org:member",
      "org:billing",
      "org:administrator",
      "admin",
      "moderator",
      "",
      "org:",
    ]) {
      const member = caller({ orgRole: role });
      expect(roleInWorkspace(org("org_1"), member), role).toBeNull();
      for (const permission of ALL_PERMISSIONS) {
        expect(hasPermission(org("org_1"), member, permission), `${role} ${permission}`).toBe(false);
      }
    }
  });

  /* A legacy personal workspace grants no Clerk permission here. Member
     creation still writes organizations; Zoom ownership is checked separately. */
  it("gives nobody a workspace that names no organization", () => {
    const orphan: WorkspaceRef = { id: "ws-orphan", kind: "personal", clerk_org_id: null };
    expect(roleInWorkspace(orphan, caller())).toBeNull();
    expect(roleInWorkspace(orphan, caller({ orgId: null }))).toBeNull();
  });
});

describe("requireWorkspaceAccess", () => {
  it("returns the role it allowed, so a caller can branch on it", () => {
    expect(requireWorkspaceAccess(org("org_1"), caller(), "billing:manage")).toBe("admin");
    expect(
      requireWorkspaceAccess(org("org_1"), caller({ orgRole: "org:moderator" }), "question:moderate"),
    ).toBe("moderator");
  });
});
