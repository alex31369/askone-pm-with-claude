import type { Metadata } from "next";
import Link from "next/link";
import { ProseBox } from "@/components/kit";
import { DocsGuide } from "@/components/DocsGuide";
import { ZoomRetention } from "@/components/ZoomRetention";
import { docsEntry } from "@/lib/docs";
import { MARKETPLACE_LISTINGS } from "@/lib/marketplace";
import {
  MEET_HOST_COOKIE_MAX_AGE, MEET_SIGN_IN_MESSAGES, OUTSIDE_MEET, ZOOM_HANDOFF_MAX_AGE, ZOOM_HOST_COOKIE_MAX_AGE,
  ZOOM_KEEP_ACTION,
} from "@/lib/zoom-policy";
import { siteHost } from "@/lib/site-url";

/* The host a reader types or sees: `askone.org` in production, the hosted
   development site's own on that site (`2026-12-04`). */
const HOST = siteHost();

const GUIDE = docsEntry("/docs/meet");

export const metadata: Metadata = {
  title: GUIDE.title,
  alternates: { canonical: GUIDE.href },
  description: GUIDE.summary,
};

const CONTACT_EMAIL = process.env.NEXT_PUBLIC_LEGAL_CONTACT_EMAIL || "";

/** Where Google lists a person's installed Marketplace apps, and where Google's
 *  own help says to uninstall one (support.google.com/marketplace/answer/
 *  13988109, read `2026-10-09`). */
const MARKETPLACE_MY_APPS = "https://workspace.google.com/marketplace/myapps";

/** The Google Meet add-on's guide (`2026-10-09`), split from `/docs/zoom`. The
 *  Meet panel runs the Zoom host's code — the same start, panel, Keep and admin
 *  link (Google Meet host) — so where this page says
 *  what `/docs/zoom` says, it is because the screen is the same one. What
 *  differs is Meet's: a Google sign-in instead of Zoom's context, a Meet
 *  activity instead of a shared screen, and Google's Marketplace for adding and
 *  removing it.
 *
 *  Every control and message it quotes is pinned against the source that
 *  renders it by `tests/unit/docs-meet.test.ts`, the way `docs-zoom.test.ts`
 *  pins the Zoom guide. Google's own labels (Install, Uninstall) are Google's,
 *  read off the public listing and Google's help, and cannot be pinned. */
export default function MeetDocsPage() {
  return (
    <DocsGuide entry={GUIDE} updated="6 November 2026">
      <p>
        Using Zoom? See <Link href="/docs/zoom">AskOne for Zoom</Link>.
        {" "}For a presentation, see <Link href="/docs/slides">AskOne for Google Slides</Link>.
      </p>
      <p>
        AskOne is live audience Q&amp;A. Inside a Google Meet call it puts a ranked wall of questions
        on the main stage, and everyone asks and upvotes from the AskOne side panel, with no AskOne
        account and no sign-up. This guide covers adding the add-on, using it during a call, and
        removing it.
      </p>

      <h2>Before you start</h2>
      <ul>
        <li>
          AskOne runs in <strong>Google Meet on the web</strong>, in the call&rsquo;s side panel and
          main stage.
        </li>
        <li>
          <strong>No AskOne account is needed for Start Q&amp;A.</strong> You sign in with Google so
          AskOne can recognise you as the host of your rooms. People taking part never sign in. You
          need an AskOne account only to keep rooms in an organization or manage an organization room.
        </li>
        <li>
          If you use Meet with a work or school account, your Google Workspace administrator can
          block add-ons. If AskOne is blocked, you cannot add it.
        </li>
      </ul>

      <h2>Adding the add-on</h2>
      <ol>
        <li>
          Open{" "}
          <a href={MARKETPLACE_LISTINGS.meet.url}>AskOne on the {MARKETPLACE_LISTINGS.meet.marketplace}</a>,
          signed in to the Google account you use for Meet, and select Install.
        </li>
        <li>
          Google shows what AskOne may see: your primary email address and your personal info, such
          as your name and profile picture. These are the sign-in scopes <code>openid</code>,{" "}
          <code>userinfo.email</code> and <code>userinfo.profile</code>. Meet needs only these sign-in
          permissions. The same add-on also works in Google Slides, where inserting or updating a join
          slide asks for access to that presentation. Of what a sign-in carries, AskOne uses only your Google
          account&rsquo;s identifier, as described below.
        </li>
        <li>
          AskOne is now among the add-ons in your Meet calls. You add it once, not per meeting.
        </li>
      </ol>

      <h2>Using it during a call</h2>

      <h3>If you are hosting</h3>
      <ol>
        <li>
          In the call, open AskOne from Meet&rsquo;s add-ons. The side panel opens on a screen headed{" "}
          <strong>AskOne in Google Meet</strong>.
        </li>
        <li>
          The first time, select <strong>Sign in with Google</strong> and choose your account in
          Google&rsquo;s pop-up. If your browser is already signed in to Google, Google may offer
          the account in its own prompt first; choosing it there works too. The panel then shows{" "}
          <strong>Start Q&amp;A</strong>. AskOne remembers you in this browser for{" "}
          {MEET_HOST_COOKIE_MAX_AGE / 86400} days, and opening the add-on renews that. Sign in with
          the same Google account on another computer and you find the same rooms.
        </li>
        <li>
          Select <strong>Start Q&amp;A</strong> after reading the consent line. The room opens with a
          six-character code and a name based on your local start time. Under the code is the
          room&rsquo;s join link, with a button that copies it for the meeting chat. It allows up to
          100 participants and always uses AI moderation. If you already have an open room, you can
          return to it, or confirm a new start after seeing which room will close and how many
          questions it holds. Cancelling keeps the existing room open.
        </li>
        <li>
          Select <strong>Present the wall to everyone</strong>. AskOne starts a Meet activity: the
          wall &mdash; the ranked queue in large type, with no ask box and no identity attached to it
          &mdash; opens on the main stage, and your side panel keeps your host controls. The button
          then reads <strong>Shared with the call</strong>.
        </li>
        <li>
          Meet tells everyone else in the call about the activity. Whoever joins it gets the wall on
          their main stage and the room in their own AskOne side panel. Anyone who has not added
          AskOne is asked to add it first; AskOne cannot add it, or join, for anyone. People who do
          not join can still take part on their phones, with the join link you paste in the chat.
        </li>
        <li>
          Review waiting questions with <strong>Approve</strong> or <strong>Hide</strong> in the side
          panel, including while the wall is up. It shows the first ten waiting questions; after each
          decision the next one can appear. If the AI cannot run, questions wait for you.
        </li>
        <li>
          <strong>Close room</strong>, in red at the foot of the room&rsquo;s card, ends participation.
          It asks first, and <strong>Keep it open</strong> changes nothing. Once the room is closed,{" "}
          <strong>Start a new Q&amp;A</strong> takes you back to the start screen.
        </li>
      </ol>
      <p>
        <strong>Change room</strong> sits beside <strong>Close room</strong> while the room is open,
        and takes you back to the start screen.
      </p>
      <p>
        To use an organization room instead, open <Link href="/">{HOST}</Link> in a browser, sign
        in and open a room there. In the side panel, under <strong>Or join one</strong>, type its code
        into <strong>Room code or link</strong> and select <strong>Open room</strong>; this needs no
        Google sign-in. A full room link works too, and spaces are ignored. Then select{" "}
        <strong>Start activity for everyone</strong> to present it to the call. Manage that room from
        the browser console; a room code alone does not grant host controls in the panel. If Google
        sign-in is unavailable, this code picker still works.
      </p>

      <h3>Keeping your rooms in AskOne</h3>
      <ol>
        <li>
          Select <strong>{ZOOM_KEEP_ACTION}</strong> on your room&rsquo;s panel, or on the start
          screen whenever it says you have rooms available to keep. This works from a later meeting
          too, including when all those rooms are closed, while the rooms still exist.
        </li>
        <li>
          The panel shows the link with a copy button beside it, and a QR code. Paste the link into a
          browser, or scan the code with your phone, then create an account or sign in. The link
          works once, within an hour; <strong>New link</strong> issues another.
        </li>
        <li>
          Choose an organization where you can manage rooms. Review the rooms&rsquo; names and
          question counts. Keep moves <strong>all</strong> your remaining rooms, rather than just the
          one you are looking at; the page warns before confirmation that an incoming open room will
          close if the organization is already at its open-room limit.
        </li>
        <li>
          Confirm the move. Join codes stay the same. Manage the rooms from your organization&rsquo;s
          console afterwards; your Google sign-in in Meet no longer reaches them.
        </li>
      </ol>

      <h3>Running the room from another screen</h3>
      <p>
        Your side panel keeps the host controls while the wall is on the main stage. To run the room
        from a second screen or your phone as well, select <strong>Get admin link</strong> in the{" "}
        <strong>Admin link</strong> card at the bottom of the panel. Paste the link into a browser
        there and select <strong>Open host controls</strong>. The link works once, within{" "}
        {ZOOM_HANDOFF_MAX_AGE / 60} minutes, and gives that browser your host controls for{" "}
        {ZOOM_HOST_COOKIE_MAX_AGE / 3600} hours. Anyone with it can run your room, so open it only on
        your own devices and never post it in the meeting chat; getting a new link cancels the old
        one.
      </p>
      <p>
        That browser opens the same host panel AskOne uses in Zoom, so its labels mention Zoom. Its
        controls work on your Meet room: approve and hide questions, run surveys and close the room.
        Present the wall from the AskOne panel inside the call, not from the second screen.
      </p>

      <h3>If you are taking part</h3>
      <ol>
        <li>
          When the host presents, join the activity Meet offers you. Your AskOne side panel opens on
          the room by itself &mdash; you do not need the code &mdash; and the wall opens on your main
          stage. If you have not added AskOne, Meet asks you to add it first.
        </li>
        <li>
          Type a question and select <strong>Ask</strong>. Upvote anyone else&rsquo;s question with
          the control beside it, and select it again to take your vote back. One vote per person per
          question.
        </li>
        <li>
          Setting a display name is optional; leave it empty to stay anonymous. Names are screened
          before anyone sees them.
        </li>
        <li>
          Answer any live survey shown above the questions. Survey answers are final once submitted.
        </li>
        <li>
          With AI moderation, the AI reads your question before anyone else sees it. It appears once
          the AI passes it; if the AI hides it, you see &ldquo;Not accepted in this room.&rdquo;
          beside it; anything the AI is unsure about waits for the host. With human moderation, every
          question waits. You can see your own waiting question; nobody else can until it is
          approved.
        </li>
      </ol>
      <p>
        You can also open AskOne yourself and type a room&rsquo;s code into{" "}
        <strong>Room code or link</strong>, without signing in.
      </p>
      <ProseBox>
        <p>
          <strong>If the panel says &ldquo;Turn cookies on to join this room.&rdquo;</strong> AskOne
          stores one cookie so that a refresh keeps you the same participant &mdash; otherwise every
          action would look like a new person and one vote could be counted twice. It holds a random
          value and nothing about you. Without it the room cannot admit you.
        </p>
      </ProseBox>

      <h2>What the add-on can and cannot see</h2>
      <ul>
        <li>
          <strong>Your Google sign-in, and only its identifier.</strong> Google gives AskOne a token,
          signed by Google, holding your account&rsquo;s identifier and, as every Google sign-in does,
          your email address, name and picture. AskOne checks Google&rsquo;s signature and keeps a
          keyed hash of the identifier, never the identifier itself; it discards your email address,
          name and picture. Google gives AskOne no access token, AskOne calls no Google API on your
          behalf, and it does not read your meetings, calendar or contacts.
        </li>
        <li>
          <strong>No meeting content or identifier is stored.</strong> AskOne does not ask Meet which
          meeting it is in or who is in the call. Daily keyed hashes limit starts by user and IP
          address and are cleared after the UTC day ends. Questions belong to the room, and the room
          belongs to its workspace; no record links it to a Meet call.
        </li>
        <li>
          <strong>Participants stay anonymous.</strong> A participant is a random token held in a
          cookie, and only a hash of it reaches our database. No email address and no IP address is
          stored against a question or a vote.
        </li>
        <li>
          <strong>One value passes through Meet.</strong> Presenting starts the activity with two
          AskOne addresses, the wall and the room, and the room&rsquo;s public code &mdash; the same
          code the wall is already showing.
        </li>
      </ul>
      <p>
        The full account of what is stored and for how long is in the{" "}
        <Link href="/privacy">Privacy Policy</Link>.
      </p>

      <h2>Removing the add-on</h2>
      <ol>
        <li>
          Open your Marketplace apps at{" "}
          <a href={MARKETPLACE_MY_APPS}>workspace.google.com/marketplace/myapps</a>, signed in to the
          Google account you added AskOne with.
        </li>
        <li>
          Next to AskOne, open its options menu, select Uninstall, then confirm with Uninstall App.
          You can also select Uninstall on{" "}
          <a href={MARKETPLACE_LISTINGS.meet.url}>AskOne&rsquo;s listing</a>.
        </li>
        <li>
          AskOne leaves your add-ons in Meet and Google Slides, since they use the same installation.
          Meet sign-in gives AskOne no access token; Google Slides uses a temporary access token only
          to insert or update join slides after you grant access to a presentation. AskOne stores no
          Google access or refresh token. If your administrator installed AskOne for your organization,
          only an administrator can remove it.
        </li>
      </ol>
      <ProseBox>
        <p>
          <strong>Rooms kept in an AskOne organization remain there when you remove the add-on.</strong>{" "}
          They remain reachable at <Link href="/">{HOST}</Link>. Temporary rooms started without
          an account follow the automatic closure and deletion below, including if you remove the
          add-on. Removing the add-on deletes nothing at AskOne by itself.
        </p>
      </ProseBox>

      <h2>Deleting your data</h2>
      <ZoomRetention />
      <p>
        For organization rooms, including rooms you kept from Google Meet, closing stops people
        joining, asking and voting; it does not delete anything, and the room can be reopened.
        Room data carries a
        retention date of <strong>30 days after the room is closed</strong> &mdash; and we are
        straight about the gap in our <Link href="/privacy">Privacy Policy</Link>: the scheduled job
        that sweeps expired organization rooms is not running yet, so in the meantime we delete on
        request, promptly.{" "}
        {CONTACT_EMAIL ? (
          <>
            Ask us at <a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a> and we will.
          </>
        ) : (
          <>Write to the postal address under Support and we will.</>
        )}
      </p>

      <h2>If something is not working</h2>
      <ul>
        <li>
          <strong>No Google prompt appears.</strong> Google&rsquo;s prompt does not appear in every
          browser &mdash; for example, not when third-party cookies are blocked. Select{" "}
          <strong>Sign in with Google</strong> instead; it signs you in through Google&rsquo;s pop-up.
        </li>
        <li>
          <strong>&ldquo;{MEET_SIGN_IN_MESSAGES.again}&rdquo;</strong> The sign-in was refused or ran
          out of time before AskOne could check it. The panel has already prepared a new attempt, so
          sign in again.
        </li>
        <li>
          <strong>&ldquo;{MEET_SIGN_IN_MESSAGES.retry}&rdquo;</strong> AskOne could not check the
          sign-in with Google just then, or the connection dropped. Try again.
        </li>
        <li>
          <strong>&ldquo;{MEET_SIGN_IN_MESSAGES.cookies}&rdquo;</strong> Google signed you in, but the
          browser refused the cookie AskOne uses to remember you, so the panel could not show your
          start screen.
        </li>
        <li>
          <strong>&ldquo;{MEET_SIGN_IN_MESSAGES.load}&rdquo;</strong> Google&rsquo;s sign-in did not
          load in the panel, for example because the network blocks it. The room-code picker below it
          still works.
        </li>
        <li>
          <strong>&ldquo;{MEET_SIGN_IN_MESSAGES.unavailable}&rdquo;</strong> AskOne cannot offer Google
          sign-in at the moment. Joining a room with its code still works.
        </li>
        <li>
          <strong>
            &ldquo;Enter a six-character room code or an AskOne room link.&rdquo;
          </strong>{" "}
          The code was not recognised. Codes are six characters; check you are reading the one from
          the room you meant.
        </li>
        <li>
          <strong>&ldquo;This room isn&rsquo;t open.&rdquo;</strong> No room answers to that code.
          Check the six characters against the wall or the join link. A room that has been{" "}
          <em>closed</em> does not give you this &mdash; it opens and says it is closed.
        </li>
        <li>
          <strong>&ldquo;This room hasn&rsquo;t opened yet.&rdquo;</strong> The code is right, but
          the room has been prepared rather than opened, so it admits nobody. Open it from the console
          at <Link href="/">{HOST}</Link>.
        </li>
        <li>
          <strong>
            &ldquo;Sharing did not finish. Check the meeting&rsquo;s sharing permissions and try
            again.&rdquo;
          </strong>{" "}
          Meet did not start the activity. A meeting&rsquo;s host can stop other people starting
          add-on activities in Meet, and AskOne cannot start one on your behalf.
        </li>
        <li>
          <strong>
            &ldquo;Reload AskOne in your meeting to restore access to your rooms. Cookies let us
            recognize them.&rdquo;
          </strong>{" "}
          The panel no longer holds your sign-in, for example because cookies were cleared. Close
          AskOne and open it again; if it asks, sign in with the same Google account.
        </li>
        <li>
          <strong>The panel shows a closed room and none of your host controls.</strong> This browser
          is not signed in with the Google account that started the room. Select{" "}
          <strong>Back to start</strong>; if it shows <strong>Sign in with Google</strong>, sign in
          with that account.
        </li>
        <li>
          <strong>&ldquo;{OUTSIDE_MEET}&rdquo;</strong> The panel could not connect to a Meet call,
          for example because its address was opened in an ordinary browser tab. Present from the
          add-on in a call, or copy the wall&rsquo;s address shown under that sentence and open it in
          a browser on the screen your audience can see.
        </li>
      </ul>
    </DocsGuide>
  );
}
