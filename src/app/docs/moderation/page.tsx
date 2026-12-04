import type { Metadata } from "next";
import { Fragment } from "react";
import Link from "next/link";
import { DocsGuide } from "@/components/DocsGuide";
import { docsEntry } from "@/lib/docs";
import { MAX_QUESTION_ANSWER } from "@/lib/limits";
import { MODERATION_CHOICES, NAME_MODERATION_REFUSAL, NAME_MODERATION_SANCTION } from "@/lib/moderation-copy";

const GUIDE = docsEntry("/docs/moderation");

export const metadata: Metadata = {
  title: GUIDE.title,
  alternates: { canonical: GUIDE.href },
  description: GUIDE.summary,
};

/** The three choices, their sentences and "What the AI checks" are rendered
 *  from `moderation-copy.ts`, the module the New room form and the console
 *  render, so this page cannot describe the AI differently from the product
 *  (it never judges topicality, and nothing here may say
 *  it does). Controls are pinned by `tests/unit/docs-moderation.test.ts`; the
 *  moderator's can/cannot lists follow the role table. */
export default function ModerationPage() {
  return (
    <DocsGuide entry={GUIDE}>
      <p>
        Every room has one of three moderation settings, chosen when the room is created and
        changeable at any time. Whichever it is, administrators and moderators can act on any
        question, and every display name is screened.
      </p>

      <h2>The three choices</h2>
      {MODERATION_CHOICES.map(choice => <Fragment key={choice.mode}>
        <h3>{choice.title}{"badge" in choice ? ` (${choice.badge.toLowerCase()})` : ""}</h3>
        <p>{choice.hint}</p>
        {"more" in choice && <>
          <p><strong>{choice.more.title}</strong></p>
          {choice.more.body.map(line => <p key={line}>{line}</p>)}
        </>}
      </Fragment>)}
      <p>
        <strong>AI moderation</strong> is the default for a new room, and it is included on every
        plan, within fair use. On the AI setting, the question text and the room&rsquo;s name
        and description go to the model; no participant name, cookie or IP address goes with that
        question. If the organization&rsquo;s AI allowance for the day runs out, or the AI cannot be
        reached, new questions wait for a person instead: the console says &ldquo;AI moderation is
        paused for today. New questions wait for you.&rdquo; when the allowance is the reason.
      </p>
      <p>
        When the AI hides a question, the person who asked it sees &ldquo;Not accepted in this
        room.&rdquo; beside it; nobody else in the room sees it.
      </p>

      <h2>Changing it during a session</h2>
      <p>
        An administrator can change a room&rsquo;s moderation before, during or after the session.
        Open <strong>Room settings</strong> at the bottom of the room&rsquo;s console and choose
        another option under <strong>Moderation</strong>. AskOne asks you to confirm, and tells you
        what happens to the questions already there:
      </p>
      <ul>
        <li>
          <strong>To No moderation</strong>: every question waiting for review becomes visible to
          everyone at once, including on the projector. The confirmation says how many first. New
          questions then appear immediately.
        </li>
        <li>
          <strong>To Human moderation</strong>: new questions wait for you. Questions already
          approved, answered, waiting or rejected keep their state.
        </li>
        <li>
          <strong>To AI moderation</strong>: the AI reviews new questions first. Questions already
          waiting are not re-judged; you still decide them.
        </li>
      </ul>
      <p>Moderators see the room&rsquo;s setting but cannot change it.</p>

      <h2>Working the queue</h2>
      <p>
        The <strong>Questions</strong> panel on the room&rsquo;s console has three views:{" "}
        <strong>Moderate</strong>, with waiting and approved questions and their controls;{" "}
        <strong>Audience view</strong>, which shows the questions as the room sees them, in the
        room&rsquo;s order; and <strong>Answered</strong>. Questions that arrive while you are working wait behind
        a <strong>new questions</strong> button at the bottom of the screen instead of moving the list
        under your finger.
      </p>
      <ul>
        <li>
          <strong>Approve</strong> or <strong>Reject</strong> a waiting question. An approved
          question reaches the phones and the projector. A question you reject reaches no screen,
          and cannot be brought back.
        </li>
        <li>
          <strong>Pin</strong> marks an approved question <strong>Up next</strong> for the whole
          room; <strong>Unpin</strong> clears it.
        </li>
        <li>
          <strong>Mark answered</strong> moves a question to the Answered view, for everyone;{" "}
          <strong>Mark unanswered</strong> moves it back.
        </li>
        <li>
          <strong>Comment</strong> adds one note of up to {MAX_QUESTION_ANSWER.toLocaleString("en-US")}{" "}
          characters, shown under the question as <strong>From the host</strong> on the phones and
          the projector. <strong>Save comment</strong> leaves the question&rsquo;s status alone;{" "}
          <strong>Save and mark answered</strong> does both. <strong>Edit comment</strong> and{" "}
          <strong>Remove comment</strong> change it later.
        </li>
        <li>
          <strong>Send back</strong>, in an approved question&rsquo;s <strong>&hellip;</strong> menu,
          returns it to waiting for review.
        </li>
      </ul>

      <h2>Questions the AI rejected</h2>
      <p>
        In an AI-moderated room, the questions the AI hides are kept in a collapsed list,{" "}
        <strong>Rejected by AI</strong>, below the queue. Only moderators and administrators can see
        it. <strong>Approve</strong> publishes a question the AI got wrong. Nothing the AI hides is
        deleted.
      </p>

      <h2>Banning a participant</h2>
      <p>
        To stop someone taking part, open the <strong>&hellip;</strong> menu on one of their
        questions, choose <strong>Ban participant</strong>, and confirm. For 24 hours they cannot
        ask, vote, set a name or answer surveys in any of your organization&rsquo;s rooms. Their
        existing questions and word cloud responses are hidden at once, and stay hidden after the
        ban ends.
      </p>
      <p>
        Participants have no accounts, so a ban applies to the browser they took part from &mdash;
        the same anonymous identity that counts their vote once. A banned participant is told they
        cannot take part right now, and when they can again.
      </p>

      <h2>Display names</h2>
      <p>
        Every display name is screened by AI before anyone sees it, in every room, whatever its
        moderation setting; only the name is sent. A name that is not accepted is refused with
        &ldquo;{NAME_MODERATION_REFUSAL}&rdquo; A clearly offensive one is also sanctioned with
        &ldquo;{NAME_MODERATION_SANCTION}&rdquo; That block covers all of your organization&rsquo;s
        rooms, and the person can still ask, vote and answer surveys without a name.
      </p>

      <h2>Inviting moderators</h2>
      <p>
        A moderator is a member of your organization with the <strong>Moderator</strong> role. An
        administrator invites them:
      </p>
      <ol>
        <li>
          On the <strong>Rooms</strong> page, open the organization switcher at the top and choose{" "}
          <strong>Manage</strong>.
        </li>
        <li>Open <strong>Members</strong> and invite them by email address.</li>
        <li>Choose <strong>Moderator</strong> as their role, and send the invitation.</li>
      </ol>
      <p>
        Once they accept and sign in, they see your organization&rsquo;s rooms. Every plan includes
        moderators.
      </p>

      <h3>What a moderator can do</h3>
      <ul>
        <li>See all of the organization&rsquo;s rooms, and open their consoles and projectors.</li>
        <li>
          Approve, reject, send back, pin and unpin questions, comment on them, and mark them
          answered or unanswered.
        </li>
        <li>Ban a participant.</li>
        <li>
          Create, launch and close surveys, choose whether their results are shared, and see their
          results.
        </li>
        <li>Read a closed room&rsquo;s Report.</li>
      </ul>

      <h3>What only an administrator can do</h3>
      <ul>
        <li>Create, open, close, reopen, rename, duplicate or delete rooms, and edit their description.</li>
        <li>Change a room&rsquo;s moderation setting.</li>
        <li>Export a room&rsquo;s questions or survey results.</li>
        <li>Invite members, and manage billing, the organization&rsquo;s logo and API tokens.</li>
      </ul>
      <p>
        Rooms themselves are in <Link href="/docs/open-a-room">Open a room</Link>.
      </p>
    </DocsGuide>
  );
}
