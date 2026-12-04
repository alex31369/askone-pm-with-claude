const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

/** SQL appends the active database expiry to participant_banned refusals. */
export function participantBanExpiry(message: string): string | null {
  const marker = "participant_banned:";
  const at = message.indexOf(marker);
  if (at < 0) return null;
  const value = message.slice(at + marker.length).trim();
  return Number.isNaN(Date.parse(value)) ? null : new Date(value).toISOString();
}

/** Deliberately approximate: this text is read by people, not used as a timer. */
export function banTimeLeft(expiresAt: string, now = new Date()): string {
  const remaining = Date.parse(expiresAt) - now.getTime();
  if (remaining <= 0) return "now";
  if (remaining < MINUTE) return "in less than a minute";
  if (remaining < HOUR) {
    const minutes = Math.ceil(remaining / MINUTE);
    return `in about ${minutes} ${minutes === 1 ? "minute" : "minutes"}`;
  }
  const hours = Math.ceil(remaining / HOUR);
  return `in about ${hours} ${hours === 1 ? "hour" : "hours"}`;
}

export function participantBanMessage(expiresAt: string | null, now = new Date()): string {
  return expiresAt
    ? `You can’t take part in this room right now. You can take part again ${banTimeLeft(expiresAt, now)}.`
    : "You can’t take part in this room right now. You can take part again after the 24-hour ban ends.";
}
