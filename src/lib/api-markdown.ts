import type { ApiQaPage } from "./host-api";

/** Plain authored text stays text when pasted into a Markdown renderer. */
export function markdownText(value: string) {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/([\\`*_{}\[\]()#+.!|~-])/g, match => `\\${match}`).replace(/\r\n?/g, "\n");
}

export function roomQaMarkdown(page: ApiQaPage): string {
  const rank = { answered: 0, approved: 1, pending: 2 };
  const questions = [...page.questions].sort((a, b) => rank[a.status] - rank[b.status] || b.votes - a.votes
    || a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id));
  const lines = [`# ${markdownText(page.room.name)} — Q&A`, "", `Room: ${page.room.code}`, ""];
  for (const question of questions) {
    lines.push(`## ${markdownText(question.body).replaceAll("\n", " ")}`, "",
      `Votes: ${question.votes}${question.status === "pending" ? " · Pending moderation" : ""}`, "",
      question.answer ? `${question.status === "answered" ? "Answer" : "Host comment"}:\n\n${markdownText(question.answer).replaceAll("\n", "\n\n")}`
        : question.status === "answered" ? "Answered in the session; no written answer." : "No written answer.", "");
  }
  if (!questions.length) lines.push("No questions on this page.", "");
  if (page.next_cursor) lines.push("More questions are available. Call get_room_qa again with cursor set to:", "", page.next_cursor, "");
  return lines.join("\n");
}
