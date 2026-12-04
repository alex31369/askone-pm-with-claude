import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  permanentRedirect: (path: string) => { throw new Error(`permanent-redirect:${path}`); },
}));

import SettingsPage from "@/app/rooms/settings/page";
import MembersPage from "@/app/rooms/members/page";

describe("retired workspace settings routes", () => {
  it.each([
    ["/rooms/settings", SettingsPage],
    ["/rooms/members", MembersPage],
  ])("permanently redirects %s to the rooms dashboard", (_path, page) => {
    expect(() => page()).toThrow("permanent-redirect:/rooms");
  });
});
