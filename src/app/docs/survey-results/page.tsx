import type { Metadata } from "next";
import Link from "next/link";
import { DocsGuide } from "@/components/DocsGuide";
import { docsEntry } from "@/lib/docs";

const GUIDE = docsEntry("/docs/survey-results");

export const metadata: Metadata = {
  title: GUIDE.title,
  alternates: { canonical: GUIDE.href },
  description: GUIDE.summary,
};

/** The Report's sections and the export actions are labels in `RoomReport.tsx`
 *  and `room-actions.ts`, pinned by `tests/unit/docs-survey-results.test.ts`.
 *  Exports are `room:manage`, the Report `room:read`. */
export default function SurveyResultsPage() {
  return (
    <DocsGuide entry={GUIDE}>
      <p>
        Survey results reach three places: your console, the audience&rsquo;s phones and the
        projector. Once a room closes, its Report adds them up beside the room&rsquo;s questions and
        participation. Administrators can also export them as CSV at any time.
      </p>

      <h2>In the console, while the session runs</h2>
      <p>
        Administrators and moderators see every launched survey&rsquo;s results as they come in, in
        the <strong>Surveys</strong> panel, whether or not they are shared with the room. A poll or
        quiz shows the votes and percentage for each option, a rating also shows its average, and a
        word cloud shows its words with a list of <strong>Responses</strong>, each of which you can{" "}
        <strong>Hide</strong>. Multiple-choice percentages are of respondents, so they can add up to
        more than 100%.
      </p>
      <p>
        To check what the room is being shown, switch the Questions panel to{" "}
        <strong>Audience view</strong>, which shows the surveys the way participants see them, or
        select <strong>Open as a participant</strong>.
      </p>

      <h2>On the phones and the projector</h2>
      <p>When <strong>Participants see results</strong> is ticked:</p>
      <ul>
        <li>
          while a poll, quiz or rating is live, each participant sees the results after answering
          it, and the projector waits;
        </li>
        <li>
          when it closes, the results go up for everyone, projector included, and a quiz shows its
          correct answer and how many people chose it;
        </li>
        <li>a word cloud is visible to everyone, projector included, from its first response.</li>
      </ul>
      <p>
        Unticked, the results stay in your console. Shared results stay on the screens until a newer
        survey takes their place or you choose <strong>Remove from screens</strong>; see{" "}
        <Link href="/docs/publish-a-survey">Publish a survey</Link>.
      </p>

      <h2>The Report, after closing</h2>
      <p>
        When a room closes, its console shows a <strong>Report</strong>, which administrators and
        moderators can read:
      </p>
      <ul>
        <li>
          <strong>Participants</strong> and <strong>Engagement</strong>: how many people took part,
          and how many of them asked, held a vote or answered a survey.
        </li>
        <li>
          <strong>Questions</strong>: how many were approved, answered, still waiting, and hidden.
        </li>
        <li>
          <strong>Participation</strong>: upvotes, askers, and people holding a vote now.
        </li>
        <li>
          <strong>Survey results</strong> for every survey, including those whose results were never
          shared.
        </li>
      </ul>
      <p>
        The figures are current rather than frozen: moderation after closing can change them.
        Someone who only read the room is not counted. Reopening the room replaces the Report with
        the live figures until it closes again.
      </p>

      <h2>Exports</h2>
      <p>
        Administrators can download a room&rsquo;s data as CSV from the <strong>Export</strong> menu
        on its console:
      </p>
      <ul>
        <li>
          <strong>Export Q&amp;A</strong>: every question that is not hidden, with the host&rsquo;s
          comment, when it was answered, the asker&rsquo;s display name, its status, votes, whether it
          was pinned and when it was asked. Available once the room has opened.
        </li>
        <li>
          <strong>Export surveys</strong>: every survey&rsquo;s totals, including results that were
          never shared and each quiz&rsquo;s correct answer. It never contains individual answers
          or who gave them; a word cloud lists each visible response with its count.
        </li>
        <li>
          <strong>Copy answers link</strong>, on a closed room: copies the public link to its
          answered questions, to share after the session. It needs no account to read, and it shows
          later changes.
        </li>
      </ul>
      <p>
        Moderators cannot export. An agent can read survey results too, with an administrator&rsquo;s
        API token; see <Link href="/docs/mcp">{docsEntry("/docs/mcp").title}</Link>.
      </p>
    </DocsGuide>
  );
}
