import { describe, expect, it } from "vitest";
import { newQuestionsLabel, splitArrivals } from "@/lib/question-arrivals";

const rows = (...ids: string[]) => ids.map(id => ({ id }));

describe("holding new arrivals in the moderator's queue", () => {
  it("keeps known rows in the server's order and holds the rest", () => {
    const { shown, held } = splitArrivals(rows("new-1", "a", "new-2", "b"), new Set(["a", "b"]));
    expect(shown.map(r => r.id)).toEqual(["a", "b"]);
    expect(held.map(r => r.id)).toEqual(["new-1", "new-2"]);
  });

  it("drops rows that left the list and never holds a known row", () => {
    const { shown, held } = splitArrivals(rows("b"), new Set(["a", "b"]));
    expect(shown.map(r => r.id)).toEqual(["b"]);
    expect(held).toEqual([]);
  });

  it("shows arrivals at once when nothing known is left on screen", () => {
    expect(splitArrivals(rows("new-1", "new-2"), new Set(["gone"]))).toEqual({ shown: rows("new-1", "new-2"), held: [] });
    expect(splitArrivals(rows("new-1"), new Set())).toEqual({ shown: rows("new-1"), held: [] });
  });

  it("counts in words a person reads", () => {
    expect(newQuestionsLabel(1)).toBe("1 new question");
    expect(newQuestionsLabel(2)).toBe("2 new questions");
  });
});
