/* Who may do what.

   Pure, so the unit suite can hold the whole model: no database, no request,
   no Clerk. The rules it encodes:

   - Permissions are strings; roles map to them. Routes check permissions.
   - The `org_id` claim is the caller's *active* organization, not the owner of
     the thing they are looking at. So the resource is resolved from the URL
     first, its workspace found, and membership of *that* workspace checked.

   Member workspaces are organizations. Anonymous Zoom workspaces have no
   Clerk owner and grant no member permissions, even if an inconsistent row
   were supplied. Their separate host credential belongs to zoom-host.ts. */

export type Permission =
  /** Open, close and reopen rooms. */
  | "room:manage"
  /** See a workspace's rooms — open and closed — and one room's own screen. */
  | "room:read"
  /** Approve, reject, and send an approved question back to the queue. */
  | "question:moderate"
  /** Draft, launch, close and reveal surveys in the owning room. */
  | "survey:manage"
  /** Ban an anonymous participant from every room the workspace owns. */
  | "participant:ban"
  /** Everything on the Invoices page: read and save billing details, list and
   *  download invoices, ask for a correction or an invoice now. Admins only, as
   *  Clerk's own Billing tab (owner, `2026-11-18`: "only admins can see and read
   *  billing"). */
  | "billing:manage"
  | "token:manage";

export type Role = "admin" | "moderator";

/** A moderator reads and moderates; only an admin opens, closes, pays
 *  and mints tokens. */
export const PERMISSIONS_BY_ROLE: Record<Role, readonly Permission[]> = {
  admin: [
    "room:manage",
    "room:read",
    "question:moderate",
    "survey:manage",
    "participant:ban",
    "billing:manage",
    "token:manage",
  ],
  moderator: ["room:read", "question:moderate", "participant:ban", "survey:manage"],
};

/** A verified Clerk session, reduced to what authorization needs. Never a
 *  decoded token: `session.ts` is the only place that produces one. */
export type Caller = {
  userId: string;
  /** The caller's *active* organization, or null. */
  orgId: string | null;
  /** Clerk's role string for that organization, e.g. `org:admin`. */
  orgRole: string | null;
};

/** Just enough of a `workspaces` row to decide. Only organizations admit a
 * Clerk member; anonymous Zoom ownership is a different credential. */
export type WorkspaceRef = {
  id: string;
  kind: string;
  clerk_org_id: string | null;
};

export class NotAllowed extends Error {
  constructor(permission: Permission) {
    super(`Not allowed: ${permission}`);
    this.name = "NotAllowed";
  }
}

export function roleInWorkspace(workspace: WorkspaceRef, caller: Caller | null): Role | null {
  if (!caller || workspace.kind !== "organization") return null;

  // Membership of *this* workspace's organization, not of whichever one the
  // caller happens to have active. This single comparison is the whole
  // cross-tenant boundary: everything else resolves the resource first and then
  // asks this.
  if (!workspace.clerk_org_id || workspace.clerk_org_id !== caller.orgId) return null;

  return ORG_ROLES[caller.orgRole ?? ""] ?? null;
}

/** Clerk's role strings, mapped onto ours. Anything not named here holds
 *  nothing — a new Clerk role is not a new capability until someone adds it.
 *
 *  `org:admin` is Clerk's own: the role it gives whoever *creates* an
 *  organization, and one an instance cannot be without. `org:moderator` is the
 *  instance's default member role, renamed (step 1). Two roles
 *  are the whole model. */
const ORG_ROLES: Record<string, Role> = {
  "org:admin": "admin",
  "org:moderator": "moderator",
};

export function hasPermission(
  workspace: WorkspaceRef,
  caller: Caller | null,
  permission: Permission,
): boolean {
  const role = roleInWorkspace(workspace, caller);
  return role !== null && PERMISSIONS_BY_ROLE[role].includes(permission);
}

/** Throws unless the caller holds the permission in *that* workspace.
 *
 *  the authorization model writes this as `requireWorkspaceAccess(workspaceId, auth, permission)`;
 *  the workspace row is passed instead of its id because every caller has just
 *  resolved it from the URL, and re-reading it would be a second query that
 *  could disagree with the first. */
export function requireWorkspaceAccess(
  workspace: WorkspaceRef,
  caller: Caller | null,
  permission: Permission,
): Role {
  const role = roleInWorkspace(workspace, caller);
  if (role === null || !PERMISSIONS_BY_ROLE[role].includes(permission)) {
    throw new NotAllowed(permission);
  }
  return role;
}
