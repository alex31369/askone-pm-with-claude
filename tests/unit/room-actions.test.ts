import { createElement, type ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Copy, Download, Link, Monitor, Plus, Square, Trash } from "lucide-react";
import { describe, expect, it, vi } from "vitest";
import type { More as MoreComponent } from "@/components/kit/More";
import { PERMISSIONS_BY_ROLE, type Permission, type Role } from "@/lib/authz";
import type { RoomStatus, WorkspaceView } from "@/lib/rooms";

// Real console, dashboard, action list and kit controls. Only the closed More
// disclosure is exposed for SSR inspection; providers/actions/router are inert.
// No browser opening, focus or geometry is simulated by this harness.
vi.mock("@clerk/nextjs", () => ({
  OrganizationSwitcher: () => null, UserButton: () => null,
  useClerk: () => ({ openOrganizationProfile: () => {} }),
}));
vi.mock("@/components/screens/WorkspaceOrganizationSwitcher", () => ({ WorkspaceOrganizationSwitcher: () => null }));
vi.mock("@/app/actions", () => ({}));
vi.mock("@/app/email-actions", () => ({}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {}, push: () => {} }) }));
vi.mock("@/components/kit", async importOriginal => ({
  ...await importOriginal<typeof import("@/components/kit")>(),
  More: ({ children }: ComponentProps<typeof MoreComponent>) => createElement("div", null,
    typeof children === "function" ? children({ close: () => {}, confirm: () => {} }) : children),
}));

import { HostRoom } from "@/components/screens/HostRoom";
import { HostRooms } from "@/components/screens/HostRooms";
import { ROOM_ACTIONS } from "@/components/screens/room-actions";

const props: ComponentProps<typeof HostRoom> = {
  room: { id: "room-a", code: "ABC123", name: "Workshop", description: null, status: "open", here: 3,
    cap: 100, questionCount: 4, waiting: 1, answered: 1, moderated: true, openFor: "01:00", createdAt: "2026-09-16T10:00:00Z",
    openedAt: "2026-09-16T10:00:00Z", startsAt: null, startsTz: null, closedOn: null,
    closedAt: null, purgeNote: null, joinedTotal: 4 },
  report: { participants: 4, engaged: 0, engagedPercent: 0, questions: { approved: 0, answered: 0, waiting: 0, hidden: 0 },
    upvotes: 0, askers: 0, votingNow: 0, surveys: [] },
  surveys: [], questions: [], options: { sort: "top", cursor: null }, nextCursor: null,
  workspace: { label: "Organization", plan: "Free", openRoomLimit: 1, participantCap: 100, role: "moderator",
    canManage: false, canTokens: false, canBilling: false, canModerate: false, canSurvey: false, canBan: false },
  code: { url: "https://askone.example/r/ABC123", path: "", size: 21, quiet: 4, png: "" },
  emailSent: false, emailConfigured: false, canRetryEmail: false,
};
const labels = {
  projector: "Open projector", "export-qa": "Export Q&A", "export-surveys": "Export surveys", "export-answers-link": "Copy answers link",
  duplicate: "Duplicate",
  open: "Open now", close: "Close room", reopen: "Reopen for participants", delete: "Delete room",
};
type ActionId = keyof typeof labels;
const glyphs = { projector: Monitor, "export-qa": Download, "export-surveys": Download, "export-answers-link": Link, duplicate: Copy,
  open: Plus, close: Square, reopen: Plus, delete: Trash };
const expectedAdmin: Record<RoomStatus, ActionId[]> = {
  prepared: ["projector", "export-surveys", "duplicate", "open", "delete"],
  open: ["projector", "export-qa", "export-surveys", "duplicate", "close"],
  closed: ["projector", "export-qa", "export-surveys", "export-answers-link", "duplicate", "reopen"],
};
const capabilityPermissions = {
  canManage: "room:manage", canModerate: "question:moderate", canBan: "participant:ban",
  canSurvey: "survey:manage", canTokens: "token:manage",
} as const satisfies Partial<Record<keyof WorkspaceView, Permission>>;
type Capability = keyof typeof capabilityPermissions;
function workspaceFor(role: Role): WorkspaceView {
  const workspace = { ...props.workspace, role };
  for (const [capability, permission] of Object.entries(capabilityPermissions)) {
    workspace[capability as Capability] = PERMISSIONS_BY_ROLE[role].includes(permission);
  }
  return workspace;
}
function actionsIn(markup: string) {
  return [...markup.matchAll(/<(a|button)\b([^>]*)>([\s\S]*?)<\/\1>/g)].flatMap(([, , attributes, content]) => {
    const id = attributes.match(/data-room-action="([^"]+)"/)?.[1] as ActionId | undefined;
    if (!id) return [];
    const glyph = content.match(/\blucide-([a-z-]+)\b/)?.[1];
    return [{ id, glyph, decorative: content.includes('aria-hidden="true"'), attributes }];
  });
}
function renderBoth(status: RoomStatus, workspace: WorkspaceView) {
  const room = { ...props.room, status };
  return [
    renderToStaticMarkup(createElement(HostRoom, { ...props, room, workspace })),
    renderToStaticMarkup(createElement(HostRooms, {
      open: status === "open" ? [room] : [], prepared: status === "prepared" ? [room] : [],
      closed: status === "closed" ? [room] : [], closedCount: status === "closed" ? 1 : 0,
      workspace, cursor: null, nextCursor: null,
    })),
  ];
}
function expectActions(markup: string, expected: ActionId[]) {
  const controls = actionsIn(markup);
  expect(controls.map(control => control.id).sort()).toEqual([...expected].sort());
  for (const control of controls) {
    const entry = ROOM_ACTIONS.find(action => action.id === control.id)!;
    const glyph = renderToStaticMarkup(createElement(entry.glyph)).match(/\blucide-([a-z-]+)\b/)?.[1];
    expect(control.glyph).toBe(glyph);
    expect(control.decorative).toBe(true);
  }
}

describe("one room action list in both presentations", () => {
  it("declares the same deliberate label and glyph for each action", () => {
    expect(ROOM_ACTIONS.map(entry => entry.id).sort()).toEqual(Object.keys(labels).sort());
    for (const entry of ROOM_ACTIONS) {
      const id = entry.id as ActionId;
      expect(entry.label).toBe(labels[id]);
      expect(entry.glyph).toBe(glyphs[id]);
    }
  });

  it.each(["prepared", "open", "closed"] as const)("preserves the exact admin and moderator action set in %s", status => {
    for (const role of ["admin", "moderator"] as const) {
      const expected = role === "admin" ? expectedAdmin[status] : ["projector"] as const;
      const [console, dashboard] = renderBoth(status, workspaceFor(role));
      expectActions(console, [...expected]);
      expectActions(dashboard, [...expected]);
      expect(actionsIn(console).map(({ id, glyph }) => ({ id, glyph })).sort((a, b) => a.id.localeCompare(b.id)))
        .toEqual(actionsIn(dashboard).map(({ id, glyph }) => ({ id, glyph })).sort((a, b) => a.id.localeCompare(b.id)));
    }
  });

  it.each(["prepared", "open", "closed"] as const)("gates %s actions on the exact capability independently of role and every neighbour", status => {
    // Invert the role label on purpose. A permission may be split from today's
    // roles later; a neighbour granted to the same roles is not interchangeable.
    for (const enabled of Object.keys(capabilityPermissions) as Capability[]) {
      const workspace = { ...props.workspace, role: "admin" as const, [enabled]: true };
      for (const markup of renderBoth(status, workspace)) {
        expectActions(markup, enabled === "canManage" ? expectedAdmin[status] : ["projector"]);
      }
    }
    const withoutManage = { ...workspaceFor("admin"), canManage: false };
    const onlyManage = { ...props.workspace, canManage: true };
    for (const markup of renderBoth(status, withoutManage)) expectActions(markup, ["projector"]);
    for (const markup of renderBoth(status, onlyManage)) expectActions(markup, expectedAdmin[status]);
  });
});
