/** A room's advertised start uses its stored zone on every surface, never the
 * server's or viewer's local zone. This is information, not an opening timer,
 * so it says "Starts", the field's own name: "Opens Nov 7" sat above a footnote
 * saying upcoming rooms open only when the host chooses Open now (design
 * review `2026-11-06`). */
export function formatRoomStarts(startsAt: string | null, startsTz: string | null): string | null {
  const when = formatRoomStartTime(startsAt, startsTz);
  return when && `Starts ${when}`;
}

/** The same clock without the word, for a cell whose column is already named
 *  Starts (the rooms list), where "Starts Nov 7" would say it twice. */
export function formatRoomStartTime(startsAt: string | null, startsTz: string | null): string | null {
  if (!startsAt || !startsTz) return null;
  const instant = new Date(startsAt);
  const date = new Intl.DateTimeFormat("en-US", {
    timeZone: startsTz, month: "short", day: "numeric",
  }).format(instant);
  const time = new Intl.DateTimeFormat("en-GB", {
    timeZone: startsTz, hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).format(instant);
  return `${date}, ${time} · ${startsTz}`;
}
