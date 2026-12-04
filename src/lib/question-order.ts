import type { Question } from "./rooms";
import type { FeedOptions } from "./feed";

/** Public rows and the member's audience view keep the same local ordering.
 * Stable ties retain the server's cursor order; this also ranks optimistic
 * public questions while their write is pending. */
export function rankQuestions(questions: Question[], sort: FeedOptions["sort"]): Question[] {
  const list = [...questions];
  if (sort === "recent") return list.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return list.sort((a, b) => {
    const aWaiting = a.status === "pending", bWaiting = b.status === "pending";
    if (aWaiting !== bWaiting) return aWaiting ? -1 : 1;
    const aDone = a.status === "answered", bDone = b.status === "answered";
    if (aDone !== bDone) return aDone ? 1 : -1;
    if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
    return b.votes - a.votes;
  });
}
