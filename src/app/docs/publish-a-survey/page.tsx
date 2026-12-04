import type { Metadata } from "next";
import Link from "next/link";
import { DocsGuide } from "@/components/DocsGuide";
import { docsEntry } from "@/lib/docs";
import {
  MAX_SURVEY_OPTION, MAX_SURVEY_OPTIONS, MAX_SURVEY_QUESTION, MAX_SURVEY_TEXT, MAX_SURVEYS_PER_ROOM,
  MIN_SURVEY_OPTIONS,
} from "@/lib/limits";
import { SURVEY_SCREENS } from "@/lib/surveys";

const GUIDE = docsEntry("/docs/publish-a-survey");

export const metadata: Metadata = {
  title: GUIDE.title,
  alternates: { canonical: GUIDE.href },
  description: GUIDE.summary,
};

/** Controls quoted here are strings in `SurveyEditor.tsx`, `SurveysPanel.tsx`,
 *  `ClosedSurveyScreens.tsx` and `AudienceSurvey.tsx`, pinned by
 *  `tests/unit/docs-publish-a-survey.test.ts`. "Participants see results" is
 *  ticked for every new survey (`newSurveyInput` in `validation.ts`); the test
 *  holds this page to that default. */
export default function PublishASurveyPage() {
  return (
    <DocsGuide entry={GUIDE}>
      <p>
        A survey asks the whole room something alongside the Q&amp;A. It appears above the questions
        on every phone and on the projector. Administrators and moderators run surveys from the{" "}
        <strong>Surveys</strong> panel on a room&rsquo;s console.
      </p>

      <h2>The kinds</h2>
      <ul>
        <li>
          <strong>Choice</strong>: a poll with {MIN_SURVEY_OPTIONS} to {MAX_SURVEY_OPTIONS} options of
          up to {MAX_SURVEY_OPTION} characters each. <strong>Single choice</strong> takes one answer;{" "}
          <strong>Multiple choice</strong> takes any number, so its percentages, which are of
          respondents, can add up to more than 100%.
        </li>
        <li>
          <strong>Quiz</strong>: a single-choice question with one option marked as correct. The
          correct answer is shown after the quiz closes, only while its results are shared. There are
          no individual scores or leaderboards.
        </li>
        <li>
          <strong>Rating</strong>: a scale of <strong>1&ndash;5</strong> or <strong>1&ndash;10</strong>,
          with optional labels for the low and the high end. Results show how many people chose each
          point, and the average.
        </li>
        <li>
          <strong>Word cloud</strong>: each participant sends one response of 1 to {MAX_SURVEY_TEXT}{" "}
          characters. The same response from several people, in any letter case, grows larger in the
          cloud.
        </li>
      </ul>
      <p>
        A survey question can be up to {MAX_SURVEY_QUESTION} characters, and a room holds up to{" "}
        {MAX_SURVEYS_PER_ROOM} surveys.
      </p>

      <h2>Draft, then launch</h2>
      <ol>
        <li>
          Select <strong>New survey</strong> and choose the kind under <strong>Survey type</strong>:{" "}
          <strong>Choice</strong>, <strong>Rating</strong>, <strong>Quiz</strong> or{" "}
          <strong>Word cloud</strong>. Each starts with an example to overwrite.
        </li>
        <li>
          Write the <strong>Survey question</strong>, then the options or the scale.{" "}
          <strong>Add option</strong> adds a choice.
        </li>
        <li>
          <strong>Participants see results</strong> is ticked for every new survey, which shares the
          results with the room. Untick it to keep the results to yourself; you can change it later.
        </li>
        <li>
          Select <strong>Create survey</strong>. The survey is saved as a draft: nobody sees it yet,
          and you can still <strong>Edit</strong> it, or remove it with <strong>Delete
          survey</strong> in its <strong>&hellip;</strong> menu.
        </li>
        <li>
          Select <strong>Launch</strong> when you want the room to answer. Launching needs an open
          room, so you can prepare drafts in an upcoming room and launch them during the session.
          Once launched, the question and its choices can no longer be changed.
        </li>
      </ol>
      <p>
        Several surveys can be live at once. Each appears on the phones and the projector, in the
        order you launched them.
      </p>

      <h2>What participants see</h2>
      <ul>
        <li>
          <strong>Before answering</strong>: the question with its choices, or a box for a word cloud
          response, and <strong>Answer</strong>. Answers are final; nobody can change theirs once it
          is sent.
        </li>
        <li>
          <strong>After answering, with results shared</strong>: the results so far. While a poll,
          quiz or rating is live, only people who have answered it see them, and the projector
          shows them when you close it.
        </li>
        <li>
          <strong>After answering, with results not shared</strong>: their own answer, and a note
          that the results are hidden unless you share them.
        </li>
        <li>
          <strong>Word clouds</strong> work differently: with results shared, everyone sees the cloud
          grow, including on the projector, whether or not they have responded. Unticking{" "}
          <strong>Participants see results</strong> takes the words off the phones and the projector
          while people can still respond. You can also hide any single response with{" "}
          <strong>Hide</strong>, in the list of <strong>Responses</strong> under the survey.
        </li>
      </ul>

      <h2>Close a survey</h2>
      <p>
        Select <strong>Close survey</strong> to stop taking answers. Closing the room closes every
        live survey at the same moment. Once a survey with shared results closes, everyone sees its
        results, on the phones and the projector, and a quiz shows its correct answer.
      </p>
      <p>
        A closed survey cannot be reopened. To ask it again while the room is open, choose{" "}
        <strong>Duplicate as a draft in this room</strong> from its <strong>&hellip;</strong> menu.
      </p>

      <h2>Take a survey off the screens</h2>
      <p>
        While no survey is live, the phones and the projector keep showing the survey you closed
        last, or every survey that closed with the room. Launching another survey takes its place.
      </p>
      <p>
        To take a closed survey down sooner, select <strong>Remove from screens</strong>. It leaves
        every phone and the projector; nothing is deleted, and its results stay on your console and
        in the room&rsquo;s Report. <strong>Show again</strong> puts it back. A survey a newer one
        has replaced says &ldquo;{SURVEY_SCREENS.superseded}&rdquo; and cannot return to the
        screens.
      </p>
      <p>
        Where the results appear, and how to export them, is in{" "}
        <Link href="/docs/survey-results">View survey results</Link>.
      </p>
    </DocsGuide>
  );
}
