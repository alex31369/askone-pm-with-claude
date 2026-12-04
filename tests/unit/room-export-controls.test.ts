import { createElement, type ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import type { More as MoreComponent } from "@/components/kit/More";

// Real room menu content and kit buttons; only the closed disclosure is opened
// by the harness. No click, browser layout, mutation, or export request is faked
// into succeeding here: those belong to the service/browser suites.
vi.mock("@/app/actions", () => ({}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => {} }) }));
vi.mock("@/components/kit", async importOriginal => ({
  ...await importOriginal<typeof import("@/components/kit")>(),
  More: ({ children }: ComponentProps<typeof MoreComponent>) => createElement("div", null,
    typeof children === "function" ? children({ close: () => {}, confirm: () => {} }) : children),
}));
import { RoomMore } from "@/components/screens/RoomMore";
import { RoomActions } from "@/components/screens/RoomActions";

it.each(["prepared", "open", "closed"] as const)("keeps every permitted %s room-menu export a ghost download link", status => {
  for (const canManage of [false, true]) {
    const html = renderToStaticMarkup(createElement(RoomMore, { room: { id: "room-a", code: "ABC123", status }, canManage }));
    const exports = [...html.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/g)]
      .filter(([, attributes]) => attributes.includes('href="/rooms/ABC123/export'));
    expect(exports).toHaveLength(canManage ? status === "prepared" ? 1 : 2 : 0);
    for (const [, attributes, content] of exports) {
      expect(attributes).toContain("btn--ghost");
      expect(content).toContain("lucide-download");
      expect(content).toMatch(/Export (?:Q&amp;A|surveys)/);
      expect(content).toContain('aria-hidden="true"');
    }
  }
});

it("does not insert exports into the prepared console's delete-only menu", () => {
  const html = renderToStaticMarkup(createElement(RoomMore, {
    room: { id: "room-a", code: "ABC123", status: "prepared" }, canManage: true, deleteOnly: true,
  }));
  expect(html).not.toContain("Export ");
});

it("separates Close from reads and paints it rose at rest, as the console's Close room is", () => {
  const html = renderToStaticMarkup(createElement(RoomMore, {
    room: { id: "room-a", code: "ABC123", status: "open" }, canManage: true,
  }));
  const divider = html.indexOf('class="overlay__rule"');
  expect(divider).toBeGreaterThan(html.indexOf('data-room-action="export-surveys"'));
  expect(divider).toBeLessThan(html.indexOf('data-room-action="close"'));
  // Design review `2026-11-06`: red on the console and grey in this menu was
  // one action in two colours. Delete keeps the hover-only danger of `…`.
  expect(html).toMatch(/<button class="btn btn--danger btn--sm btn--tap"[^>]*data-room-action="close"/);
});

it.each(["prepared", "open", "closed"] as const)("gives every %s dashboard room action a decorative glyph", status => {
  const html = renderToStaticMarkup(createElement(RoomMore, {
    room: { id: "room-a", code: "ABC123", status }, canManage: true,
  }));
  const controls = [...html.matchAll(/<(a|button)\b([^>]*)>([\s\S]*?)<\/\1>/g)];
  const missingGlyphs = controls
    .filter(([, , , content]) => !content.includes("<svg") || !content.includes('aria-hidden="true"'))
    .map(([, , , content]) => content.replace(/<[^>]+>/g, "").trim());
  expect(missingGlyphs).toEqual([]);
});

it("puts the console's Close room in the danger tier behind a hairline, confirms with a danger Close room beside a ghost Cancel, and offers it only under room:manage", () => {
  // Owner, 2026-10-06: the member console matches the meeting host panel. A
  // destructive confirm is never the amber primary, and Cancel stays ghost
  // with the initial focus. `roomActionsFor` grants Close on `room:manage`,
  // the permission `closeRoom` checks, which only an organization admin holds.
  const render = (canManage: boolean) => renderToStaticMarkup(createElement(RoomActions, {
    room: { id: "room-a", code: "ABC123", status: "open" }, canManage, presentation: "console", revealing: false,
  }));
  const html = render(true);
  const close = html.indexOf('<div class="cluster push room-actions__close">');
  expect(close).toBeGreaterThan(html.indexOf('data-room-action="projector"'));
  expect(html.slice(close)).toMatch(/^<div class="cluster push room-actions__close"><button class="btn btn--danger btn--sm btn--tap" data-room-action="close"/);
  const dialog = html.slice(html.indexOf("<dialog"));
  expect(dialog).toMatch(/<button class="btn btn--danger btn--sm btn--tap"[^>]*>Close room<\/button>/);
  expect(dialog).toMatch(/<button class="btn btn--ghost btn--sm btn--tap"[^>]*data-overlay-autofocus[^>]*>Cancel<\/button>/);
  expect(dialog).not.toContain("btn--primary");
  // A moderator holds no room:manage: the console offers them no Close room.
  const moderator = render(false);
  expect(moderator).toContain('data-room-action="projector"');
  expect(moderator).not.toContain("Close room");
});
