/** Anonymous room lifetime (owner, `2026-10-02`): a room closes 48 hours
 * after it opens, so it can be prepared the day before an event and a test
 * question cannot shorten it, and is deleted 7 days after it closes. Open
 * time plus deletion plus one 15-minute expiry run must stay under ten days:
 * Zoom requires deletion within ten days of uninstall, and these rooms
 * deliberately have no uninstall webhook (48 h + 7 d + 15 min = 9 d 15 min).
 * The SQL is `zoom_room_deadline` and `expire_zoom_rooms` in
 * 20261003120001; a unit test holds the two in agreement. */
export const ZOOM_OPEN_MAX_SECONDS = 48 * 60 * 60;
export const ZOOM_CLOSED_RETENTION_SECONDS = 7 * 24 * 60 * 60;
/** The lifetime in words, for every screen and page that states it. */
export const ZOOM_LIFETIME_SENTENCE = `Rooms close ${ZOOM_OPEN_MAX_SECONDS / 3600} hours after they open `
  + `and are deleted ${ZOOM_CLOSED_RETENTION_SECONDS / 86400} days after they close unless you keep them.`;
export const ZOOM_EXPIRY_INTERVAL_MINUTES = 15;
export const ZOOM_HOST_COOKIE_MAX_AGE = 6 * 60 * 60;
export const ZOOM_KEEP_TICKET_MAX_AGE = 60 * 60;
/** The host-controls link: long enough to copy it to another screen, short
 *  enough that one left in a chat or a clipboard is soon worthless. */
export const ZOOM_HANDOFF_MAX_AGE = 10 * 60;
export const ZOOM_HANDOFF_COOKIE = "askone_zoom_handoff";
export const ZOOM_USER_START_LIMIT = 10;
export const ZOOM_IP_START_LIMIT = 30;
export const ZOOM_GLOBAL_START_LIMIT = 500;
export const ZOOM_WAITING_PAGE_SIZE = 10;

/** Reads mirror inline/scheduled expiry without mutating from a GET. An open
 * room is counted until its scheduled close plus retention. */
export function isRetainedZoomRoom(room: { status: string; opened_at: string | null; closed_at: string | null }, now = Date.now()): boolean {
  const closed = room.status === "closed" ? Date.parse(room.closed_at ?? "")
    : room.status === "open" ? Date.parse(room.opened_at ?? "") + ZOOM_OPEN_MAX_SECONDS * 1000 : NaN;
  return closed + ZOOM_CLOSED_RETENTION_SECONDS * 1000 > now;
}
export const ZOOM_HOST_COOKIE = "askone_zoom_host";
/** Reserved namespace: real Zoom user ids never contain a colon. Every test
 * Home URL uses this one identity, regardless of its query parameter value. */
/** The one action that carries a Zoom user's rooms into an account. It is
 * named on the panel, the Terms, the retention notice and the Zoom guide, so
 * it lives here and they import it (owner, 2026-10-01: a separate "Sign up"
 * link that carried nothing promised exactly what it did not do). */
export const ZOOM_KEEP_ACTION = "Sign up to keep your rooms";
/** What the Zoom panel says outside a meeting — said, not shown in the error
 *  colour: outside Zoom this is the expected state of a page someone opened
 *  deliberately, such as a host's second screen, not a failure to fix. It is
 *  also true when a Zoom client could not start the SDK, so it says what
 *  works rather than where you are (L3). A plain module, so the server-
 *  rendered Zoom guide can quote the same string. */
export const OUTSIDE_ZOOM = "Presenting works from the AskOne panel inside a Zoom meeting. To show the wall from another screen or browser, open its address there.";
export const ZOOM_TEST_HOST_UID = "askone:test-host";
/** Overwritten by proxy; a browser cannot choose its authorization surface. */
export const ZOOM_HOST_SURFACE_HEADER = "x-askone-zoom-host-surface";

/** What a copy control in the meeting panel says when the frame refused the
 *  clipboard and the text was selected instead (the admin, keep and join
 *  links). A plain module, so the browser suite can wait for the same words. */
export const SELECTED_TO_COPY = "Selected. Press Ctrl+C (⌘C on a Mac) to copy it.";

/** What the Meet panel says outside a meeting (see OUTSIDE_ZOOM). */
export const OUTSIDE_MEET = "Presenting works from the AskOne add-on inside a Google Meet call. To show the wall from another screen or browser, open its address there.";

/** The Google Meet host (owner, 2026-10-02). Meet's SDK names no user, so a
 *  host signs in with Google once; the cookie then slides for about 30 days,
 *  re-signed whenever the add-on opens. Its own name, path and signing key, so
 *  a Zoom credential is never read as a Meet one or the reverse. */
export const MEET_HOST_COOKIE = "askone_meet_host";
export const MEET_HOST_COOKIE_MAX_AGE = 30 * 24 * 60 * 60;
/** The Meet sign-in nonce (Google Identity Services, 2026-10-06): the one-time
 *  value Google copies into the ID token, held by the browser it was issued
 *  to. An hour, as long as the token itself lives; the panel renews it before
 *  then. Read only by `/embed/meet/sign-in`. */
export const MEET_NONCE_MAX_AGE = 60 * 60;
export const MEET_NONCE_COOKIE = "askone_meet_nonce";
/** What `/embed/meet/sign-in` answers; the panel words each one. */
export type MeetSignInStatus = "signed-in" | "expired" | "refused" | "used" | "retry" | "unavailable";
/** What the signed-out Meet panel says when sign-in does not finish. A plain
 *  module, so the browser suite can assert the same strings. */
export const MEET_SIGN_IN_MESSAGES = {
  again: "Sign-in didn't finish. Select Sign in with Google to try again.",
  retry: "Google couldn't confirm your sign-in just now. Try again in a moment.",
  unavailable: "Sign-in isn't available right now. You can still join a room with its code.",
  load: "Google sign-in couldn't load. Check your connection, then reopen AskOne.",
  cookies: "Your browser didn't keep the sign-in. Allow cookies for this meeting app, then try again.",
} as const;
/** Meet uid namespace: `google:<sub>`, hashed like Zoom's uid, so the two
 *  (and `chatgpt:`) can never name the same workspace. */
export const MEET_UID_PREFIX = "google:";

export type HostVendor = "zoom" | "meet";

export const zoomHostCookieOptions = {
  httpOnly: true,
  secure: true,
  sameSite: "none" as const,
  partitioned: true,
  path: "/embed/zoom",
  maxAge: ZOOM_HOST_COOKIE_MAX_AGE,
};

export const meetHostCookieOptions = {
  httpOnly: true,
  secure: true,
  sameSite: "none" as const,
  partitioned: true,
  path: "/embed/meet",
  maxAge: MEET_HOST_COOKIE_MAX_AGE,
};

/** Partitioned and SameSite=None like the host cookie, because the panel is
 *  a cross-site frame inside meet.google.com; narrower in path and life. */
export const meetNonceCookieOptions = {
  httpOnly: true,
  secure: true,
  sameSite: "none" as const,
  partitioned: true,
  path: "/embed/meet/sign-in",
  maxAge: MEET_NONCE_MAX_AGE,
};

export function hostCookie(vendor: HostVendor) {
  return vendor === "meet"
    ? { name: MEET_HOST_COOKIE, options: meetHostCookieOptions }
    : { name: ZOOM_HOST_COOKIE, options: zoomHostCookieOptions };
}
