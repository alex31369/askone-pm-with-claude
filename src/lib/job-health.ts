/** How old the newest run of the 15-minute cleanup job may be before its
 *  witness reports it stopped. Computation, not measurement: the job is
 *  scheduled `*\/15 * * * *` and records the start of its 15-minute slot, so a
 *  healthy reading is under about 20 minutes old; 60 minutes is four slots, a
 *  stop rather than one late or skipped run. The deletion promise has days of
 *  slack (seven days after close plus one run, under Zoom's ten), so an hour's
 *  delay before an alert costs nothing anyone was promised. */
export const JOB_STALE_AFTER_MINUTES = 60;

export type JobHealth = {
  ok: boolean;
  body: { status: "ok" | "stale"; zoomExpiry: { lastRun: string | null; ageMinutes: number | null } };
};

export function zoomExpiryHealth(lastSlot: string | null, now: number): JobHealth {
  const last = lastSlot ? Date.parse(lastSlot) : NaN;
  if (!Number.isFinite(last)) return { ok: false, body: { status: "stale", zoomExpiry: { lastRun: null, ageMinutes: null } } };
  const ageMinutes = Math.max(0, Math.floor((now - last) / 60_000));
  const ok = ageMinutes <= JOB_STALE_AFTER_MINUTES;
  return { ok, body: { status: ok ? "ok" : "stale", zoomExpiry: { lastRun: new Date(last).toISOString(), ageMinutes } } };
}
