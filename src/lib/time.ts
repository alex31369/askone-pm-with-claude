/* Civil times have no offset until they are paired with a time zone. These
   helpers use Intl's zone rules on both client and server, never the machine's
   local zone. Date values and returned instants have millisecond precision. */

const DAY = 86_400_000;
const WALL_TIME = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?$/;

/** Validate a zone and return the runtime's canonical name for storage. */
export function canonicalizeTimeZone(timeZone: string): string {
  // An omitted zone would silently select the server/browser's own zone.
  if (typeof timeZone !== "string") throw new RangeError("Choose a valid time zone.");
  return new Intl.DateTimeFormat(undefined, { timeZone }).resolvedOptions().timeZone;
}

function utcDate(year: number, month: number, day: number, hour: number, minute: number,
  second: number, millisecond: number): Date {
  const date = new Date(0);
  // Date.UTC treats years 0–99 as 1900–1999; setUTCFullYear preserves the year.
  date.setUTCFullYear(year, month - 1, day);
  date.setUTCHours(hour, minute, second, millisecond);
  return date;
}

function parseWallTime(wallTime: string): Date {
  const match = typeof wallTime === "string" ? WALL_TIME.exec(wallTime) : null;
  if (!match) throw new RangeError("Enter a valid local date and time.");
  const [, y, mo, d, h, mi, s = "0", fraction = ""] = match;
  const [year, month, day, hour, minute, second, millisecond] =
    [y, mo, d, h, mi, s, fraction.padEnd(3, "0")].map(Number);
  const date = utcDate(year, month, day, hour, minute, second, millisecond);
  if (year < 1 || date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day || date.getUTCHours() !== hour ||
    date.getUTCMinutes() !== minute || date.getUTCSeconds() !== second) {
    throw new RangeError("Enter a valid local date and time.");
  }
  return date;
}

function zoneFormatter(timeZone: string): Intl.DateTimeFormat {
  return new Intl.DateTimeFormat("en-US", {
    timeZone: canonicalizeTimeZone(timeZone),
    calendar: "gregory",
    numberingSystem: "latn",
    era: "short",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  });
}

/** The zone's civil fields expressed on a UTC scale, solely for arithmetic. */
function wallDateAt(instant: Date, formatter: Intl.DateTimeFormat): Date {
  const parts = Object.fromEntries(formatter.formatToParts(instant)
    .map(({ type, value }) => [type, value]));
  const year = parts.era === "BC" ? 1 - Number(parts.year) : Number(parts.year);
  return utcDate(year, Number(parts.month), Number(parts.day), Number(parts.hour),
    Number(parts.minute), Number(parts.second), instant.getUTCMilliseconds());
}

/** Convert YYYY-MM-DDTHH:mm[:ss[.SSS]] in a zone to an instant.
 * Uses compatible disambiguation: a repeated time chooses the earlier instant;
 * a skipped time moves forward by the gap's size. Invalid calendar dates fail.
 */
export function wallTimeToInstant(wallTime: string, timeZone: string): Date {
  const wallEpoch = parseWallTime(wallTime).getTime();
  const formatter = zoneFormatter(timeZone);
  const offsets = new Set<number>();
  // Surrounding days supply both offsets, including a zone skipping a whole
  // date. We verify candidates against Intl; no one-hour DST assumption.
  for (const delta of [-2 * DAY, 0, 2 * DAY]) {
    const probe = new Date(wallEpoch + delta);
    offsets.add(wallDateAt(probe, formatter).getTime() - probe.getTime());
  }
  const candidates = [...offsets].map((offset) => {
    const instant = new Date(wallEpoch - offset);
    return { instant, difference: wallDateAt(instant, formatter).getTime() - wallEpoch };
  });
  const matches = candidates.filter(({ difference }) => difference === 0)
    .sort((a, b) => a.instant.getTime() - b.instant.getTime());
  if (matches.length) return matches[0].instant;

  // In a gap, using the old offset lands after the jump and preserves the
  // position within the skipped interval (02:30 becomes 03:30 for a 1h gap).
  const afterGap = candidates.filter(({ difference }) => difference > 0)
    .sort((a, b) => a.difference - b.difference)[0];
  if (afterGap) return afterGap.instant;
  throw new RangeError("This local time cannot be resolved in the chosen time zone.");
}

/** Format an instant for datetime-local, without rounding. Zero seconds and
 * milliseconds are omitted; nonzero values are preserved. String instants
 * require an explicit Z or numeric offset. The supported civil years are 1–9999.
 * A repeated hour's two instants have identical wall text; converting it back
 * chooses the earlier occurrence, so retain an unchanged stored instant as-is.
 */
export function instantToWallTime(instant: string | Date, timeZone: string): string {
  let date: Date;
  if (typeof instant === "string") {
    const match = /^(.*)(Z|[+-]\d{2}:\d{2})$/.exec(instant);
    if (!match) throw new RangeError("An instant must include a time zone offset.");
    parseWallTime(match[1]);
    date = new Date(instant);
  } else {
    date = instant;
  }
  if (!(date instanceof Date) || !Number.isFinite(date.getTime())) {
    throw new RangeError("Enter a valid instant.");
  }
  const wallDate = wallDateAt(date, zoneFormatter(timeZone));
  if (wallDate.getUTCFullYear() < 1 || wallDate.getUTCFullYear() > 9999) {
    throw new RangeError("Enter a date between years 1 and 9999.");
  }
  const iso = wallDate.toISOString();
  if (wallDate.getUTCMilliseconds() !== 0) return iso.slice(0, -1);
  if (wallDate.getUTCSeconds() !== 0) return iso.slice(0, 19);
  return iso.slice(0, 16);
}
