/* The machine's numbers, as the screens read them. Pure, and `now` is always a
   parameter so the unit suite can hold them. */

/** Elapsed whole minutes, then hours and minutes. An opening under a minute
 * stays honest rather than rounding a few seconds up to a minute. */
export function elapsedLabel(from: string | Date, now: Date): string {
  const start = from instanceof Date ? from : new Date(from);
  const minutes = Math.max(0, Math.floor((now.getTime() - start.getTime()) / 60_000));
  if (minutes === 0) return "<1 min";
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

export function pluralLabel(count: number, singular: string, plural = `${singular}s`): string {
  return count === 1 ? singular : plural;
}

/** The day a room closed: `Aug 21`. */
export function dayLabel(iso: string): string {
  return new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

/** Room data is purged 30 days after close. What the row says about
 *  it, or null once that date has passed. */
export function purgeLabel(purgeAfter: string | null, now: Date): string | null {
  if (!purgeAfter) return null;
  const days = Math.ceil((new Date(purgeAfter).getTime() - now.getTime()) / 86_400_000);
  if (days <= 0) return "deleted";
  return days === 1 ? "deleted tomorrow" : `deleted in ${days} days`;
}
