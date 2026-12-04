import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ db: () => { throw new Error("descriptions need no database"); } }));
vi.mock("@/lib/env", () => ({ env: () => ({ API_TOKEN_PEPPER: "unit-pepper".repeat(4), APP_URL: "https://askone.example" }) }));
vi.mock("@/lib/session", () => { throw new Error("Bearer routes imported Clerk"); });

const { MCP_TOOLS } = await import("@/lib/mcp-server");

/* Directories score tool definitions (Glama's TDQS, 2026-10-06) and agents choose
   tools from these sentences alone. The first scores marked every read tool down for
   the same gap: no explicit routing between siblings. Each description must say when
   to use the tool, and every write must say it needs rooms:write. */
const writes = new Set(["create_room", "create_survey", "close_room", "close_survey", "moderate_question", "answer_question", "open_room"]);

describe("host MCP tool descriptions", () => {
  it.each(MCP_TOOLS.map(tool => [tool.name, tool.description] as const))("%s says when to use it", (name, description) => {
    expect(description).toMatch(/\bUse it\b/);
    expect(description.length).toBeLessThan(900);
    if (writes.has(name)) expect(description).toContain("rooms:write");
  });

  it("every tool has a title and the hint Anthropic's connector directory requires", () => {
    // claude.com/docs/connectors/building/submission: a title and readOnlyHint
    // or destructiveHint on every tool; the portal flags any tool without them.
    for (const tool of MCP_TOOLS) {
      expect(tool.title, tool.name).toMatch(/^[A-Z][^\n]{2,60}$/);
      expect(tool.annotations.title, tool.name).toBe(tool.title);
      expect(typeof tool.annotations.readOnlyHint, tool.name).toBe("boolean");
      expect(typeof tool.annotations.destructiveHint, tool.name).toBe("boolean");
      expect(tool.annotations.readOnlyHint, tool.name).toBe(!writes.has(tool.name));
    }
    expect(new Set(MCP_TOOLS.map(tool => tool.title)).size).toBe(MCP_TOOLS.length);
  });

  it("every tool an id comes from is named by the tool that needs it", () => {
    const text = (name: string) => MCP_TOOLS.find(tool => tool.name === name)!.description;
    expect(text("close_survey")).toContain("get_survey_results");
    expect(text("moderate_question")).toContain("get_room_qa");
    expect(text("answer_question")).toContain("get_room_qa");
    expect(text("list_rooms")).toContain("code");
  });
});
