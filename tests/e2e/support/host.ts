import { createHash } from "node:crypto";
import "dotenv/config";
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { setupClerkTestingToken } from "@clerk/testing/playwright";
import type { Page } from "@playwright/test";
import { insert, remove, rpc, select } from "./seeded";

/* What the authenticated harness makes real: the Clerk **development**
   instance, the development database, and a browser. What it fakes: nothing on
   the identity side — the host signs in the way a host signs in, through
   Clerk's own `<SignIn />`, and the session that comes out is a real one.

   Two things make that possible without a mailbox:

   - a **test email**: any address carrying the `+clerk_test` subaddress is one
     Clerk never sends mail to, and always accepts the fixed code for
     (`TEST_VERIFICATION_CODE`). Both live in `.env`; `.env.example` has
     their placeholders.
   - a **testing token**: Clerk's bot protection refuses a headless browser.
     `clerkSetup()` fetches one, once, in `auth-setup.ts`, and
     `setupClerkTestingToken` attaches it to the browser's calls to Clerk.

   Never against production, never with a person's real account:
   everything this file touches, it resets. */

const SEED_FILE = resolve(process.cwd(), "tests/e2e/.auth.json");
const CLERK_API = "https://api.clerk.com/v1";

export type TestHost = {
  email: string;
  userId: string;
  /** The Clerk organization this host acts in, when the instance makes every
   *  session pick one. That organization's workspace is the one the app uses
   *  (`callerWorkspace`), and its rooms moderate. */
  orgId: string | null;
};

export type AuthSeed = {
  /** The host the journey belongs to. */
  hostA: TestHost;
  /** A second host, who must never see a thing of A's. */
  hostB: TestHost;
  /** A moderator in host A's organization: everything A can do to a question,
   *  and nothing A can do to a room. */
  moderator: TestHost;
  /** A closed room in A's workspace, seeded so the isolation spec has one to be
   *  refused without depending on another spec having run first. */
  otherRoomCode: string;
  otherRoomName: string;
  /** True when the room the journey opens holds questions back. That is now a
   *  choice the host makes in the open-room form, ticked by default,
   * so the spec reads it rather than assuming. */
  moderated: boolean;
};

/* ── the two accounts ───────────────────────────────────────────────────── */

/** The test addresses. B is derived from A rather than configured, so there is
 *  one variable to set and no way to set it half-way. */
export function testEmails(): { a: string; b: string } {
  const a = required("TEST_ADMIN_EMAIL");
  if (!a.includes("+clerk_test")) {
    throw new Error(
      `TEST_ADMIN_EMAIL must be a Clerk test address — it has to carry the +clerk_test ` +
        `subaddress, which is what makes Clerk send no mail and take TEST_VERIFICATION_CODE. ` +
        `Got: ${a}`,
    );
  }
  const [local, domain] = a.split("@");
  return { a, b: `${local.replace("+clerk_test", ".b+clerk_test")}@${domain}` };
}

export function verificationCode(): string {
  return required("TEST_VERIFICATION_CODE");
}

function required(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(
      `The authenticated e2e suite needs ${name} — see .env.example. ` +
        `The public suite (npm run e2e) needs none of it.`,
    );
  }
  return value;
}

/* ── Clerk, through its Backend API ─────────────────────────────────────── */

async function clerkApi<T>(path: string, init: RequestInit = {}): Promise<T> {
  const response = await fetch(`${CLERK_API}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${required("CLERK_SECRET_KEY")}`,
      "Content-Type": "application/json",
      ...(init.headers ?? {}),
    },
  });
  const text = await response.text();
  if (!response.ok) {
    throw new Error(`Clerk ${init.method ?? "GET"} ${path} → ${response.status} ${text}`);
  }
  return (text ? JSON.parse(text) : null) as T;
}

/** The test user, created on the first run and reused after it. A dedicated
 *  account on the development instance — never a person's. */
export async function ensureUser(email: string): Promise<string> {
  const found = await clerkApi<{ id: string }[]>(
    `/users?email_address=${encodeURIComponent(email)}`,
  );
  if (found.length > 0) return found[0].id;

  const created = await clerkApi<{ id: string }>("/users", {
    method: "POST",
    body: JSON.stringify({ email_address: [email], skip_password_requirement: true }),
  });
  return created.id;
}

/** Whether this instance makes every session choose an organization before it
 *  becomes usable. Read, never set: it is the instance's configuration, and
 *  changing it is a person's decision. */
export async function forcesOrganizationSelection(): Promise<boolean> {
  const settings = await clerkApi<{ force_organization_selection?: boolean }>(
    "/instance/organization_settings",
  );
  return settings.force_organization_selection === true;
}

/** Clerk's `choose-organization` task stands between sign-in and the app: while
 *  it is pending the session is not a signed-in session. Clerk resolves it by
 *  itself only from the user's last active organization; when that is gone it
 *  asks even a one-organization user, and `signInAsHost` chooses for them.
 *
 *  Returns the organization's id, because Phase 2 needs it: an organization
 *  workspace is what the app resolves for a caller with one active, and its
 *  rooms are the moderated ones. */
export async function ensureOrganization(userId: string, name: string): Promise<string> {
  const memberships = await clerkApi<{ data: { organization: { id: string } }[] }>(
    `/users/${userId}/organization_memberships?limit=1`,
  );
  if (memberships.data.length > 0) return memberships.data[0].organization.id;

  const created = await clerkApi<{ id: string }>("/organizations", {
    method: "POST",
    body: JSON.stringify({ name, created_by: userId }),
  });
  return created.id;
}

/** The organization a user is already in, or null. */
export async function organizationOf(userId: string): Promise<string | null> {
  const memberships = await clerkApi<{ data: { organization: { id: string } }[] }>(
    `/users/${userId}/organization_memberships?limit=1`,
  );
  return memberships.data[0]?.organization.id ?? null;
}

/** Put a user in an organization with a role, or move them to it.
 *
 *  The role string is Clerk's, and `src/lib/authz.ts` is what maps it onto
 *  ours — so this is also the check that the role we ask Clerk for is one the
 *  product actually recognises. */
export async function ensureMembership(
  orgId: string,
  userId: string,
  role: string,
): Promise<void> {
  const mine = await clerkApi<{ data: { organization: { id: string } }[] }>(
    `/users/${userId}/organization_memberships?limit=100`,
  );

  if (mine.data.some((m) => m.organization.id === orgId)) {
    await clerkApi(`/organizations/${orgId}/memberships/${userId}`, {
      method: "PATCH",
      body: JSON.stringify({ role }),
    });
    return;
  }

  await clerkApi(`/organizations/${orgId}/memberships`, {
    method: "POST",
    body: JSON.stringify({ user_id: userId, role }),
  });
}

/** Which roles this instance actually has. `org:moderator` is Clerk's default
 *  *member* role renamed (step 1), so an instance that skipped
 *  that step does not have it — the harness reads the list rather than assuming
 *  a name, and the moderator specs skip when it is missing. */
export async function organizationRoles(): Promise<string[]> {
  const roles = await clerkApi<{ data: { key: string }[] }>("/organization_roles?limit=50");
  return roles.data.map((r) => r.key);
}

/* ── the database side ──────────────────────────────────────────────────── */

/** Everything this host owns, gone. Deleting the workspace cascades to its
 *  rooms, participants, questions, votes and bans — the cascade the migration
 *  declares and the integration suite pins — and the app makes a fresh
 *  workspace the next time the host is seen (`callerWorkspace`). */
export async function resetHost(userId: string, orgId?: string | null): Promise<void> {
  // The workspace the app uses is the caller's organization's. The by-user
  // delete stays for rows left by earlier phases, when a workspace could be
  // personal — it matches nothing on a clean instance and costs one statement.
  await remove("workspaces", `clerk_user_id=eq.${userId}`);
  if (orgId) await remove("workspaces", `clerk_org_id=eq.${orgId}`);
}

/** A person the suite signed up through Clerk's own UI, gone: each of their
 *  organizations and its workspace (which cascades to the rooms), then the
 *  user. Only ever called with an address the calling spec minted itself. */
export async function deleteSignedUpUser(email: string): Promise<void> {
  if (!email.includes("+clerk_test")) throw new Error("Refusing to delete a non-test account.");
  const users = await clerkApi<{ id: string }[]>(`/users?email_address=${encodeURIComponent(email)}`);
  for (const user of users) {
    const memberships = await clerkApi<{ data: { organization: { id: string } }[] }>(`/users/${user.id}/organization_memberships?limit=10`);
    for (const { organization } of memberships.data) {
      await remove("workspaces", `clerk_org_id=eq.${organization.id}`);
      await clerkApi(`/organizations/${organization.id}`, { method: "DELETE" });
    }
    await remove("workspaces", `clerk_user_id=eq.${user.id}`);
    await clerkApi(`/users/${user.id}`, { method: "DELETE" });
  }
}

/** A room in a host's workspace that nobody signed in to create: the thing the
 *  *other* host must not be able to reach. Closed, so it never competes with
 *  the one open room Free allows. */
export async function seedClosedRoom(
  owner: { userId: string; orgId: string | null },
  name: string,
): Promise<string> {
  // Into the workspace the app will resolve for this caller: their active
  // organization's. A room anywhere else would be invisible on `/rooms`, and
  // the spec would be asserting against a room the host cannot actually see.
  if (!owner.orgId) {
    throw new Error(
      `${owner.userId} has no organization. Every workspace is an organization ` +
        ` — check that organizations are enabled on the instance.`,
    );
  }
  const [workspace] = await insert("workspaces", {
    kind: "organization",
    clerk_org_id: owner.orgId,
  });

  const alphabet = "ABCDEFGHJKMNPQRTUVWXYZ2346789";
  const code = `H${Array.from(
    { length: 5 },
    () => alphabet[Math.floor(Math.random() * alphabet.length)],
  ).join("")}`;

  await insert("rooms", {
    workspace_id: workspace.id,
    code,
    name,
    participant_cap: 100,
    status: "closed",
    closed_at: new Date(Date.now() - 3_600_000).toISOString(),
    purge_after: new Date(Date.now() + 29 * 86_400_000).toISOString(),
  });

  return code;
}

/** A **second open room** in the same workspace, past the plan's limit.
 *
 *  The dashboard gives every live row the same menu and console link, and the
 *  only thing that made the rooms after the first different was that a Free
 *  plan cannot open two — so the case was untestable through the UI on the
 *  account the suite has. This opens one directly, with the limit lifted,
 *  purely so a spec can exercise two live rows at once. */
export async function seedSecondOpenRoom(
  owner: { userId: string; orgId: string | null },
  name: string,
): Promise<string> {
  if (!owner.orgId) throw new Error(`${owner.userId} has no organization.`);

  // Find-or-create, unlike `seedClosedRoom`: that one runs in global setup
  // where nothing exists yet, and this runs mid-suite, by which point the host
  // has signed in and the app has made their workspace already.
  const existing = await select("workspaces", `clerk_org_id=eq.${owner.orgId}&select=id`);
  const workspace =
    existing[0] ?? (await insert("workspaces", { kind: "organization", clerk_org_id: owner.orgId }))[0];

  const alphabet = "ABCDEFGHJKMNPQRTUVWXYZ2346789";
  const code = `S${Array.from(
    { length: 5 },
    () => alphabet[Math.floor(Math.random() * alphabet.length)],
  ).join("")}`;

  // Through `open_room`, not an insert: the room has to be the shape the
  // product produces, moderation flag included. The limit is lifted here and
  // only here — enforcing it is what `tests/integration/invariants.test.ts`
  // is for.
  const [room] = await rpc("open_room", {
    p_workspace_id: workspace.id,
    p_code: code,
    p_name: name,
    p_participant_cap: 100,
    p_open_limit: 99,
    p_moderated: true,
  });

  const [participant] = await rpc("join_room", {
    p_room_id: room.id, p_token_hash: createHash("sha256").update(`second-room:${code}`).digest("hex"),
  });
  const [question] = await rpc("ask_question", {
    p_room_id: room.id, p_participant_id: participant.id, p_body: "A question for the second session.",
  });
  if (question.status !== "pending") throw new Error("Second room fixture must have a pending question.");

  return code;
}

/* ── signing in, the way a host does ────────────────────────────────────── */

/** Through Clerk's own `<SignIn />`: the address, then the code. No shortcut
 *  past the UI, because the UI is what Phase 1 ships and the Clerk policy
 *  forbids rebuilding it — if Clerk's component stops working for us, this is
 *  the suite that has to notice. */
export async function signInAsHost(page: Page, email: string, destination = "/rooms", organizationName?: string): Promise<void> {
  await setupClerkTestingToken({ page });
  await page.goto(destination === "/rooms" ? "/sign-in" : `/sign-in?redirect_url=${encodeURIComponent(destination)}`);

  await completeClerkTestSignIn(page, email);
  const chooser = page.getByRole("heading", { name: "Choose an organization", exact: true });
  await Promise.race([page.waitForURL(`**${destination}`, { timeout: 60_000 }), chooser.waitFor({ timeout: 60_000 })]);
  if (await chooser.isVisible()) {
    await page.getByText(organizationName ?? await soleOrganizationName(email), { exact: true }).last().click();
  }
  // Clerk sends the session home and `/` redirects to `/rooms`.
  await page.waitForURL(`**${destination}`, { timeout: 60_000 });
}

/** Clerk asks for an organization whenever the user's last active one is gone,
 *  even with a single membership: deleting an organization the user last used
 *  clears it. The OAuth acceptance's disposable second organization did, and
 *  every fresh host sign-in in the suite then stopped at the chooser
 *  (`2026-10-06`). A host with one organization picks it; so does this. */
async function soleOrganizationName(email: string): Promise<string> {
  const users = await clerkApi<{ id: string }[]>(`/users?email_address=${encodeURIComponent(email)}`);
  if (users.length !== 1) throw new Error(`Expected one development user for ${email}.`);
  const memberships = await clerkApi<{ data: { organization: { name: string } }[] }>(
    `/users/${users[0].id}/organization_memberships?limit=2`,
  );
  if (memberships.data.length !== 1) {
    throw new Error(`${email} stopped at Clerk's organization chooser with ${memberships.data.length} memberships; pass the organization to choose.`);
  }
  return memberships.data[0].organization.name;
}

/** Same native Clerk email/code UI on the app and the OAuth Account Portal.
 * The caller navigates and supplies the testing-token route before calling. */
export async function completeClerkTestSignIn(page: Page, email: string): Promise<void> {
  const identifier = page.locator('input[name="identifier"]');
  await identifier.waitFor();
  await identifier.fill(email);

  // The code field appears before the code has been asked for, and a code
  // filled into it early is refused with "You need to send a verification code
  // before attempting to verify" — the field is the pixels, `prepare_first_factor`
  // is the event (and `2026-08-31` building this suite).
  const sent = page.waitForResponse((r) => r.url().includes("prepare_first_factor"));
  // `Continue`, exactly: a social button reads "Sign in with Google Continue".
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await sent;

  const code = page.locator('input[autocomplete="one-time-code"]');
  await code.waitFor();
  await code.fill(verificationCode());
}

/** Open the organization profile through the switcher that owns its custom
 * page registrations. Calling Clerk's programmatic opener would bypass those
 * registrations and test a different, incomplete modal. */
export async function openOrganizationProfile(page: Page, section?: string): Promise<void> {
  await page.locator(".cl-organizationSwitcherTrigger").click();
  // Clerk's element key, never its label. The English strings ship from Clerk's
  // CDN at runtime rather than from `node_modules`, so a vendor release can
  // reword a button with nothing in our tree to diff: 7.8.2 renders this one as
  // "Manage", and `getByText("Manage organization")` timed out on six specs at
  // once with the popover plainly open behind it. The key is the stable half of
  // the contract and it is what `appearance` already targets elsewhere.
  // (Measured off the rendered popover, `2026-09-20`.)
  await page.locator(".cl-organizationSwitcherPopoverActionButton__manageOrganization").click();
  const profile = page.locator(".cl-organizationProfile-root");
  await profile.waitFor();
  if (section) {
    // Below Clerk's own breakpoint the section nav collapses behind a hamburger
    // inside the modal, and it collapses by *visibility*, not by removing
    // anything. Measured `2026-09-20`: at 1280 the five section buttons are
    // visible and `cl-navbarMobileMenuButton` is not; at 390 that inverts
    // exactly — every section button still in the DOM, every one hidden. So a
    // name lookup resolves and then waits forever on something that will never
    // be visible, which is why three specs burned their whole budget (120s,
    // 150s, 240s) looking like slow journeys rather than wrong ones.
    //
    // Both lines below are load-bearing. The toggle is only visible when it is
    // the one in use, so the desktop path is unchanged. And opening the drawer
    // renders a *second* copy of every section button, so the match has to be
    // scoped to what is actually on screen or it is ambiguous.
    const drawer = profile.locator(".cl-navbarMobileMenuButton");
    if (await drawer.isVisible()) await drawer.click();
    await profile.getByRole("button", { name: section, exact: true })
      .locator("visible=true").first().click();
  }
}

/* ── the seed file ──────────────────────────────────────────────────────── */

export function writeAuthSeed(seed: AuthSeed): void {
  writeFileSync(SEED_FILE, JSON.stringify(seed, null, 2));
}

export function readAuthSeed(): AuthSeed {
  return JSON.parse(readFileSync(SEED_FILE, "utf8")) as AuthSeed;
}
