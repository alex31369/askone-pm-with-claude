import {
  ZOOM_CLOSED_RETENTION_SECONDS, ZOOM_EXPIRY_INTERVAL_MINUTES, ZOOM_KEEP_ACTION, ZOOM_OPEN_MAX_SECONDS,
} from "@/lib/zoom-policy";

/** One published retention promise across privacy, terms and the Zoom guide.
 * Its durations are checked against the applied SQL, not pinned as prose. */
export function ZoomRetention() {
  return (
    <p data-retention="anonymous-zoom">
      A room started without an AskOne account, in Zoom, Google Meet, Google Slides or ChatGPT, closes automatically{" "}
      <strong>{ZOOM_OPEN_MAX_SECONDS / 3600} hours after it opens</strong>, unless you close it sooner.
      Its questions, votes, participant hashes and display names are deleted{" "}
      <strong>{ZOOM_CLOSED_RETENTION_SECONDS / 86400} days after it closes</strong>.
      Cleanup runs every <strong>{ZOOM_EXPIRY_INTERVAL_MINUTES} minutes</strong>;
      when no rooms remain, the anonymous workspace and its keyed user hash are deleted too.
      Before deletion, <strong>{ZOOM_KEEP_ACTION}</strong> lets you move all your remaining rooms
      into an organization after creating an account or signing in, and confirming. Their join codes stay the same, the anonymous workspace
      and its user hash are removed, and the rooms follow the organization retention policy.
    </p>
  );
}
