import type { Metadata } from "next";
import Link from "next/link";
import { DocsGuide } from "@/components/DocsGuide";
import { docsEntry } from "@/lib/docs";
import { MAX_DISPLAY_NAME, MAX_QUESTION } from "@/lib/limits";
import { NAME_MODERATION_REFUSAL } from "@/lib/moderation-copy";
import { FREE, PREMIUM } from "@/lib/plan";
import { CODE_ALPHABET } from "@/lib/room-code";
import { siteHost } from "@/lib/site-url";

/* The host a reader types or sees: `askone.org` in production, the hosted
   development site's own on that site (`2026-12-04`). */
const HOST = siteHost();

const GUIDE = docsEntry("/docs/invite-participants");

export const metadata: Metadata = {
  title: GUIDE.title,
  alternates: { canonical: GUIDE.href },
  description: GUIDE.summary,
};

/** The characters a join code never uses, derived from the alphabet that
 *  draws codes, so the sentence cannot outlive a change to it. */
const UNUSED = [..."ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789"].filter(character => !CODE_ALPHABET.includes(character));
const unusedList = `${UNUSED.slice(0, -1).join(", ")} or ${UNUSED.at(-1)}`;

/** Quoted controls and messages are strings in `HostRoom.tsx`, `JoinQr.tsx`,
 *  `CopyLink.tsx`, `room-actions.ts`, `RoomPage.tsx`, `actions.ts` and
 *  `EmbedSession.tsx`, pinned by `tests/unit/docs-invite-participants.test.ts`. */
export default function InviteParticipantsPage() {
  return (
    <DocsGuide entry={GUIDE} updated="9 October 2026">
      <p>
        Your audience needs a phone or laptop with a browser: no account, no app, nothing to
        install. They join with the room&rsquo;s link, its six-character code or its QR code.
      </p>

      <h2>The link, the code and the QR code</h2>
      <p>
        Every room&rsquo;s link is <strong>{HOST}/r/</strong> followed by its join code. Both are
        at the top of the room&rsquo;s console, under <strong>Join code</strong>.
      </p>
      <ul>
        <li>
          <strong>Copy link</strong>, the copy icon, puts the link on your clipboard for a chat, an
          email or a calendar invitation.
        </li>
        <li>
          <strong>Show QR</strong> shows a QR code for the link, and <strong>Download PNG</strong>{" "}
          saves it for a slide.
        </li>
        <li>
          <strong>Open as a participant</strong> opens the room in a new tab exactly as your audience
          gets it.
        </li>
      </ul>
      <p>
        To type the code instead of scanning, people go to {HOST}/r/ and add the six
        characters. Upper or lower case both work, and codes never use {unusedList}, so there is
        nothing to mistake for something else.
      </p>
      <p>
        You can send the link before the session. Until you open the room it says &ldquo;This room
        hasn&rsquo;t opened yet&rdquo;, and it switches to the room by itself once you do.
      </p>

      <h2>The projector view</h2>
      <p>
        Select <strong>Open projector</strong> on the room&rsquo;s console. It opens in a new tab:
        put that tab on the screen behind you, or share it in your call. The projector shows the
        join code in large type with its QR code, the top questions ranked by votes, and any live
        surveys. It has no controls, so nothing you click lands on the wall, and it is always dark,
        whichever theme you use.
      </p>
      <p>
        The projector needs no sign-in, so it can run on any computer. It shows only what the whole
        room can see: approved questions, never anyone&rsquo;s waiting one. It updates by itself.
      </p>

      <h2>What joining looks like</h2>
      <ol>
        <li>Someone opens the link or scans the code, and the room opens in their browser.</li>
        <li>
          They type a question of up to {MAX_QUESTION} characters and select <strong>Ask</strong>.
          If it has to wait for review, it shows as <strong>Waiting for the host</strong>: they can
          see their own waiting question, and nobody else can until it is approved.
        </li>
        <li>
          They upvote the questions they want answered, and can take a vote back. <strong>Top</strong>{" "}
          ranks the questions by votes and <strong>Recent</strong> by time; <strong>Answered</strong>{" "}
          collects the ones you have marked answered.
        </li>
        <li>
          They answer any live survey shown above the questions. An answer cannot be changed once
          it is sent.
        </li>
      </ol>
      <p>
        An open room needs one cookie, which holds a random number and nothing else: it keeps a
        person&rsquo;s questions theirs and counts their vote once. With cookies switched off, the
        room asks them to &ldquo;Turn cookies on to join this room.&rdquo; Reading a closed room needs
        no cookie.
      </p>

      <h2>Display names</h2>
      <p>
        People ask as a guest unless they add a name. They select <strong>Guest &middot; add a
        name</strong> under the question box, type up to {MAX_DISPLAY_NAME} characters and select{" "}
        <strong>Save</strong>. The name is shown on their questions; leaving it empty keeps them a
        guest.
      </p>
      <p>
        Every name is screened before anyone sees it, in every room, whatever its moderation. A name
        that is not accepted gets &ldquo;{NAME_MODERATION_REFUSAL}&rdquo; A clearly offensive one
        also stops that person adding a name in your organization&rsquo;s rooms for 24 hours; they
        can still ask, vote and answer surveys. More in <Link href="/docs/moderation">Moderation</Link>.
      </p>

      <h2>How many people can join</h2>
      <ul>
        <li>
          <strong>{FREE.planName}</strong>: up to {FREE.participantCap.toLocaleString("en-US")}{" "}
          participants in each room.
        </li>
        <li>
          <strong>{PREMIUM.planName}</strong>: up to {PREMIUM.participantCap.toLocaleString("en-US")}{" "}
          participants in each room.
        </li>
      </ul>
      <p>
        A participant is counted the first time they take part: ask, vote, set a name or answer a
        survey. Reading the room does not count. Once a room is full, a newcomer who tries to take
        part sees &ldquo;This room is full &mdash; it has reached the number of people the plan
        allows.&rdquo; Everyone already counted carries on. The limit applies to each room
        separately, and the console&rsquo;s <strong>Joined</strong> figure shows how close you are.
        A room keeps the limit of the plan it opened under; reopening it applies the
        organization&rsquo;s current plan.
      </p>

      <h2>Zoom, Google Meet, Google Slides and ChatGPT</h2>
      <ul>
        <li>
          <strong>Zoom</strong>: the AskOne app puts the wall on the meeting&rsquo;s shared screen,
          and everyone asks from the Apps panel. To use a room you opened here, type its code into{" "}
          <strong>Room code or link</strong>. See <Link href="/docs/zoom">AskOne for Zoom</Link>.
        </li>
        <li>
          <strong>Google Meet</strong>: if you use the AskOne add-on, type the room&rsquo;s code or
          link into{" "}
          <strong>Room code or link</strong>, select <strong>Open room</strong>, then{" "}
          <strong>Start activity for everyone</strong> to share the room with the call. See{" "}
          <Link href="/docs/meet">AskOne for Google Meet</Link>.
        </li>
        <li>
          <strong>Google Slides</strong>: start Q&amp;A from the AskOne sidebar and insert a join
          slide with the room&rsquo;s link and QR code. See{" "}
          <Link href="/docs/slides">AskOne for Google Slides</Link>.
        </li>
        <li>
          <strong>ChatGPT</strong>: create a room or a poll from a conversation. See{" "}
          <Link href="/docs/chatgpt">AskOne for ChatGPT</Link>.
        </li>
      </ul>
      <p>In every case, people can also join with the link or the code on their own phones.</p>
    </DocsGuide>
  );
}
