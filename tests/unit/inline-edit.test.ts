import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

// Real wrappers, shared primitive and validation. Mutation/router adapters are
// inert; authenticated browser cases own click, persistence and permission tests.
const mutations = vi.hoisted(() => ({ name: vi.fn(), description: vi.fn() }));
vi.mock("@/app/actions", () => ({ updateRoomName: mutations.name, updateRoomDescription: mutations.description }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh() {} }) }));
import { RoomNameEditor } from "@/components/screens/RoomNameEditor";
import { RoomDescription } from "@/components/screens/RoomDescription";
import { InlineEdit } from "@/components/kit/InlineEdit";
import { UNREACHABLE } from "@/lib/action-call";

beforeEach(() => { vi.clearAllMocks(); mutations.name.mockResolvedValue({ ok: true }); mutations.description.mockResolvedValue({ ok: true }); });

describe("one inline pattern for name and description", () => {
  it("renders plain text and one pencil, with no resting input or Save", () => {
    const name = RoomNameEditor({ code: "ABC123", name: "<b>Room</b>" });
    const description = RoomDescription({ code: "ABC123", description: "Notes", canManage: true })!;
    expect(name.type).toBe(InlineEdit);
    expect(description.props.children.type).toBe(InlineEdit);
    for (const element of [name, description]) {
      const markup = renderToStaticMarkup(element);
      expect(markup).not.toMatch(/<(input|textarea|form)\b/);
      expect(markup.match(/<button\b/g)).toHaveLength(1);
      expect(markup).not.toContain(">Save<");
    }
    expect(renderToStaticMarkup(name)).toContain("&lt;b&gt;Room&lt;/b&gt;");
  });

  it("leaves a moderator's description readable without offering edits", () => {
    const element = RoomDescription({ code: "ABC123", description: "Notes", canManage: false })!;
    const markup = renderToStaticMarkup(element);
    expect(markup).toContain("Notes");
    expect(markup).not.toMatch(/<(button|input|textarea|form)\b/);
    expect(RoomDescription({ code: "ABC123", description: null, canManage: false })).toBeNull();
  });

  it("validates name bounds before a write and returns action failures to the shared editor", async () => {
    const editor = RoomNameEditor({ code: "ABC123", name: "Original" });
    expect(await editor.props.onSave("x".repeat(81))).toBe("A room name is at most 80 characters.");
    expect(mutations.name).not.toHaveBeenCalled();
    expect(await editor.props.onSave("Renamed")).toBeNull();
    expect(mutations.name).toHaveBeenCalledWith("ABC123", "Renamed");
    mutations.name.mockResolvedValueOnce({ error: "Wait before trying again." });
    expect(await editor.props.onSave("Retry draft")).toBe("Wait before trying again.");
    mutations.name.mockRejectedValueOnce(new Error("network"));
    expect(await editor.props.onSave("Uncertain draft")).toBe(UNREACHABLE);
  });
});
