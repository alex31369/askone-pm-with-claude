/** The moderator's queue holds new arrivals instead of inserting them
 *  (`2026-09-25`, owner). Waiting questions lead the queue, so every poll that
 *  brought one pushed each row below it down — measured at a 0.031 layout
 *  shift per two arrivals — and a moderator reaching for Approve could have the
 *  row move under the tap. Rows the moderator already has on screen keep their
 *  place and update in place; the rest wait behind a count until asked for.
 *
 *  An empty list holds nothing: with no row to move and nothing to mis-tap,
 *  a first question simply appears. */
export function splitArrivals<T extends { id: string }>(rows: readonly T[], known: ReadonlySet<string>): {
  shown: T[];
  held: T[];
} {
  const shown: T[] = [];
  const held: T[] = [];
  for (const row of rows) (known.has(row.id) ? shown : held).push(row);
  if (shown.length === 0) return { shown: held, held: [] };
  return { shown, held };
}

export function newQuestionsLabel(count: number): string {
  return count === 1 ? "1 new question" : `${count} new questions`;
}
