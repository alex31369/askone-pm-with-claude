import type { Metadata } from "next";
import Link from "next/link";
import { DocsGuide } from "@/components/DocsGuide";
import { ZoomRetention } from "@/components/ZoomRetention";
import { docsEntry } from "@/lib/docs";
import { MAX_PREPARED_ROOMS } from "@/lib/limits";

const GUIDE = docsEntry("/docs/close-a-room");

export const metadata: Metadata = {
  title: GUIDE.title,
  alternates: { canonical: GUIDE.href },
  description: GUIDE.summary,
};

const CONTACT_EMAIL = process.env.NEXT_PUBLIC_LEGAL_CONTACT_EMAIL || "";

/** Retention is the one part of this guide that is a promise, so none of it is
 *  written fresh. The organization-room paragraph is `/docs/zoom`'s, which
 *  agrees with `/privacy` and `/terms`: a 30-day retention date and no running
 *  purge job, so nothing here promises automatic deletion.
 *  Anonymous rooms render the shared `ZoomRetention` statement, whose durations
 *  are checked against SQL. `tests/unit/docs-close-a-room.test.ts` pins the
 *  agreement with the privacy policy, not the words alone. */
export default function CloseARoomPage() {
  return (
    <DocsGuide entry={GUIDE}>
      <p>
        Closing a room ends the session&rsquo;s participation without deleting anything. This guide
        covers what closing does, reopening and duplicating a room, and how long AskOne keeps room
        data.
      </p>

      <h2>Close a room</h2>
      <p>
        Select <strong>Close room</strong> on the room&rsquo;s console, or in the room&rsquo;s{" "}
        <strong>&hellip;</strong> menu on the Rooms page, and confirm. Only administrators can close
        a room. Closing:
      </p>
      <ul>
        <li>stops anyone new joining, and stops questions, votes and survey answers;</li>
        <li>
          closes every live survey at the same moment, and the results you shared go up for
          everyone, including on the projector;
        </li>
        <li>
          keeps everything else: the link still opens the room to read its questions and its
          Answered view, and the projector keeps working.
        </li>
      </ul>
      <p>
        Closing does not delete the room, its questions or its survey results, and a closed room no
        longer counts toward your plan&rsquo;s open-room limit.
      </p>

      <h2>Reopen</h2>
      <p>
        <strong>Reopen for participants</strong>, on a closed room&rsquo;s console, lets people join,
        ask, vote and answer again. It continues the same session: the questions, votes and results
        are all still there. Reopening needs a free open-room slot, keeps the room&rsquo;s moderation
        setting and does not relaunch closed surveys. It also applies your organization&rsquo;s
        current plan to the room, so an upgrade since the room opened raises its participant limit.
        A room started without an account, in Zoom, Google Meet, Google Slides or ChatGPT, cannot be reopened
        unless you first keep it in an organization (below).
      </p>

      <h2>Duplicate</h2>
      <p>
        <strong>Duplicate</strong> starts a new session from an old one. The copy is an upcoming room
        with a new code. It keeps the name, the description, the moderation setting and a draft of
        every survey, ready to launch again, but none of the start time, questions, votes,
        participants or answers. You can duplicate a room in any state, and the copy counts toward
        your {MAX_PREPARED_ROOMS} upcoming rooms.
      </p>
      <p>Reopen continues a session; Duplicate starts a new one.</p>

      <h2>What stays readable</h2>
      <ul>
        <li>
          The room&rsquo;s link: anyone who has it can read the approved and answered questions, with
          your comments. Asking and voting are off.
        </li>
        <li>The projector, which says the room is closed.</li>
        <li>
          The room&rsquo;s console, for your organization&rsquo;s members, with the Report and, for
          administrators, the exports (see <Link href="/docs/survey-results">View survey
          results</Link>).
        </li>
      </ul>
      <p>
        Only upcoming rooms can be deleted from the console, with <strong>Delete room</strong>. A room
        that has been opened stays readable as described here.
      </p>

      <h2>How long room data is kept</h2>
      <h3>Organization rooms</h3>
      <p>
        Data in organization rooms, including rooms you kept from Zoom, Google Meet, Google Slides or ChatGPT,
        carries a retention date of <strong>30 days after the room is closed</strong> &mdash; and we
        are straight about the gap in our <Link href="/privacy">Privacy Policy</Link>: the scheduled
        job that sweeps expired organization rooms is not running yet, so in the meantime we delete
        on request, promptly.{" "}
        {CONTACT_EMAIL ? (
          <>
            Ask us at <a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a> and we will.
          </>
        ) : (
          <>Write to the postal address under Support and we will.</>
        )}
      </p>
      <p>Export what you need before then.</p>

      <h3>Rooms started without an account</h3>
      <ZoomRetention />
      <p>
        What AskOne stores about participants, and for how long, is in the{" "}
        <Link href="/privacy">Privacy Policy</Link>.
      </p>
    </DocsGuide>
  );
}
