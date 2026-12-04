import { describe, expect, it } from "vitest";
import { roomQaMarkdown } from "@/lib/api-markdown";
import type { ApiQaPage } from "@/lib/host-api";

const question = (body: string, status: "pending" | "approved" | "answered", votes: number, answer: string | null = null) => ({
  id: body, body, status, votes, answer, answered_at: null, pinned: false, created_at: "2026-09-20T10:00:00Z", display_name: null,
});
const page: ApiQaPage = { room: { code: "ABC123", name: "Workshop", status: "closed", description: null,
  created_at: "2026-09-20T10:00:00Z", opened_at: null, closed_at: null,
  counts: { questions: 4, pending: 1, answered: 1, participants: 3, active: 0 } },
  questions: [question("Waiting", "pending", 90), question("Less popular", "approved", 1), question("Popular", "approved", 8, "Open guidance."),
    question("Answered", "answered", 2, "A host comment.")], next_cursor: null };
describe("FAQ Markdown", () => {
  it("labels answered text Answer and other-status text Host comment", () => {
    expect(roomQaMarkdown(page)).toBe("# Workshop — Q&A\n\nRoom: ABC123\n\n## Answered\n\nVotes: 2\n\nAnswer:\n\nA host comment\\.\n\n## Popular\n\nVotes: 8\n\nHost comment:\n\nOpen guidance\\.\n\n## Less popular\n\nVotes: 1\n\nNo written answer.\n\n## Waiting\n\nVotes: 90 · Pending moderation\n\nNo written answer.\n");
  });
  it("escapes markup, links and images in all authored fields and carries continuation", () => {
    const text = roomQaMarkdown({ ...page, room: { ...page.room, name: "<img src=x>" },
      questions: [question("![image](https://example.com)", "answered", 0, "<script>alert(1)</script>\n**bold**")], next_cursor: "opaque" });
    expect(text).not.toContain("<script>"); expect(text).not.toContain("<img");
    expect(text).toContain("\\!\\[image\\]\\(https://example\\.com\\)");
    expect(text).toContain("&lt;script&gt;alert\\(1\\)&lt;/script&gt;");
    // The footer names the input argument (cursor), not the result field (next_cursor):
    // the schemas are strict, so an agent passing next_cursor gets Invalid tool arguments.
    expect(text).toContain("Call get_room_qa again with cursor set to:\n\nopaque");
    expect(text).not.toContain("next_cursor");
  });
});
