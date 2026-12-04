import type { Metadata } from "next";
import Link from "next/link";
import { Prose, ProseBox, ProseMeta } from "@/components/kit";
import { ADDRESS_LINE, COMPANY } from "@/lib/legal";
import { ZoomRetention } from "@/components/ZoomRetention";
import { MARKETPLACE_LISTINGS } from "@/lib/marketplace";
import { OUTSIDE_ZOOM, ZOOM_HOST_COOKIE_MAX_AGE, ZOOM_KEEP_ACTION } from "@/lib/zoom-policy";
import { siteHost } from "@/lib/site-url";

/* The host a reader types or sees: `askone.org` in production, the hosted
   development site's own on that site (`2026-12-04`). */
const HOST = siteHost();

const GUIDE_SUMMARY =
  "How to add, use and remove the AskOne app for Zoom: live audience Q&A inside a meeting.";

/** Bump when the instructions change, not when the file does. Deliberately not
 *  `LEGAL_UPDATED`: that date marks a change to the terms and the policy, and a
 *  support page borrowing it would move every time they did. */
const GUIDE_UPDATED = "9 October 2026";

export const metadata: Metadata = {
  title: "AskOne for Zoom",
  alternates: { canonical: "/docs/zoom" },
  description: GUIDE_SUMMARY,
};

const CONTACT_EMAIL = process.env.NEXT_PUBLIC_LEGAL_CONTACT_EMAIL || "";

/** The Zoom Marketplace listing must point at a vendor-hosted guide covering
 *  adding, using and removing the app, so this page is written for a reviewer
 *  as much as for a host. It stays out of `sitemap.ts` because it is support
 *  material for one integration rather than a page the product is trying to be
 *  found by; since the docs section (`/docs`, 2026-10-06) the docs index and
 *  `/support` link to it. `robots.ts` already allows it, which is what the
 *  listing needs. It is Zoom's guide only: Google Meet has its own at
 *  `/docs/meet` (`2026-10-09`), and the line under the date points there.
 *
 *  Every control quoted below is a string in `EmbedSession.tsx`,
 *  `ZoomHostPanel.tsx` or `embed-bridge.ts`, pinned by `tests/unit/docs-zoom.test.ts` so a rename
 *  goes red here rather than leaving a support page describing buttons that no
 *  longer exist. Anonymous-room retention is shared with privacy and terms,
 *  with agreement and SQL durations checked separately. */
export default function ZoomDocsPage() {
  return (
    <>
      <Prose>
        <h1>AskOne for Zoom</h1>
        <ProseMeta>Last updated {GUIDE_UPDATED}</ProseMeta>

        <p>
          Using Google Meet? See <Link href="/docs/meet">AskOne for Google Meet</Link>.
          {" "}For a presentation, see <Link href="/docs/slides">AskOne for Google Slides</Link>.
        </p>
        <p>
          AskOne is live audience Q&amp;A. Inside a Zoom meeting it puts a ranked wall of questions
          on the shared screen, and everyone else asks and upvotes from the Apps panel on their own
          machine &mdash; with no account and no sign-up. This guide covers adding the app, using it
          during a meeting, and removing it.
        </p>

        <h2>Before you start</h2>
        <ul>
          <li>
            The <strong>Zoom desktop client</strong> for Windows or macOS, with Zoom Apps SDK 0.16
            or later. Mobile, Zoom Rooms, the web client and the PWA are not supported in this
            release, and the app will not appear there.
          </li>
          <li>
            <strong>No AskOne account is needed for Start Q&amp;A.</strong> You must have added
            the app so Zoom can identify you as its host. Guests can join a room with its code;
            they do not see Start Q&amp;A. You need an AskOne account only to keep rooms in an
            organization or manage an organization room.
          </li>
          <li>
            Your Zoom account must allow apps in meetings. If your Zoom administrator has locked
            that down, AskOne will not be listed in the Apps panel.
          </li>
        </ul>

        <h2>Adding the app</h2>
        <ol>
          <li>
            Open{" "}
            <a href={MARKETPLACE_LISTINGS.zoom.url}>AskOne on the {MARKETPLACE_LISTINGS.zoom.marketplace}</a>,
            or select <strong>Apps</strong> in the Zoom desktop client and search for{" "}
            <strong>AskOne</strong> there.
          </li>
          <li>
            Select <strong>Add</strong>. Zoom shows what the app may do. AskOne asks for one
            permission, <code>zoomapp:inmeeting</code> &mdash; permission to run in a meeting you
            are already in &mdash; and nothing else. Approve it to continue.
          </li>
          <li>
            Zoom hands you back to AskOne, which discards the installation parameters and opens the
            panel. There is no account to connect and no password to enter: AskOne is never
            issued a Zoom access token and never calls Zoom&rsquo;s API for your data.
          </li>
          <li>
            AskOne is now in the <strong>Apps</strong> panel of any meeting you join. You add it
            once, not per meeting.
          </li>
        </ol>

        <h2>Using it during a meeting</h2>

        <h3>If you are hosting</h3>
        <ol>
          <li>
            In the meeting, select <strong>Apps</strong> on the toolbar and open{" "}
            <strong>AskOne</strong>. The panel opens on a screen headed{" "}
            <strong>AskOne in Zoom</strong>.
          </li>
          <li>
            Select <strong>Start Q&amp;A</strong> after reading the consent line. The room opens
            with a six-character code and a name based on your local start time. Under the code is
            the room&rsquo;s join link, with a button that copies it for the meeting chat. It
            allows up to 100 participants and always uses AI moderation. If you already have an open room,
            you can return to it, or confirm a new start after seeing which room will close and
            how many questions it holds. Cancelling keeps the existing room open.
          </li>
          <li>
            Select <strong>Present the wall</strong>. AskOne switches to the projector view &mdash;
            the ranked queue in large type, with no ask box and no identity attached to it.
          </li>
          <li>
            Select <strong>Share wall and invite everyone</strong>. Zoom shares that wall with the
            meeting and invites every participant to open AskOne in their own panel. The presenter
            controls then leave the screen, so the call sees the wall rather than your buttons.
          </li>
          <li>
            Return to the host panel to review waiting questions with <strong>Approve</strong>
            or <strong>Hide</strong>. It shows the first ten waiting questions; after each
            decision the next one can appear. If the AI cannot run, questions wait for you.
          </li>
          <li>
            <strong>Close room</strong>, in red at the foot of the room&rsquo;s card, ends participation.
            It asks first, and <strong>Keep it open</strong> changes nothing. Once the room is
            closed, <strong>Start a new Q&amp;A</strong> takes you back to the start screen.
          </li>
        </ol>
        <p>
          <strong>Change room</strong> sits beside those controls while the room is in the panel
          and before you present it, and takes you back to the start screen or picker. Once the wall is shared the
          presenter controls leave the screen by design, so to point the panel somewhere else
          after that, close AskOne and open it again from the <strong>Apps</strong> panel.
        </p>
        <p>
          To use an organization room instead, open <Link href="/">{HOST}</Link> in a browser,
          sign in and open a room there. In the panel, type its code into <strong>Room code or link</strong>
          and select <strong>Open room</strong>. A full room link works too, and spaces are ignored.
          Manage that room from the browser console; a room code alone does not grant host
          controls in the panel. If Start Q&amp;A is unavailable, this code picker still works.
        </p>

        <h3>Keeping your rooms in AskOne</h3>
        <ol>
          <li>
            Select <strong>{ZOOM_KEEP_ACTION}</strong> on your room&rsquo;s panel, or on the start
            screen whenever it says you have rooms available to keep. This works from a later
            meeting too, including when all those rooms are closed, while the rooms still exist.
          </li>
          <li>
            Zoom does not open links from an app panel, so the panel shows the link with a copy
            button beside it, and a QR code. Paste the link into a browser, or scan the code with
            your phone, then create an account or sign in. The link works once, within an
            hour; <strong>New link</strong> issues another.
          </li>
          <li>
            Choose an organization where you can manage rooms. Review the rooms&rsquo; names and
            question counts. Keep moves <strong>all</strong> your remaining rooms, rather than
            just the one you are looking at; the page warns before confirmation that an incoming
            open room will close if the organization is already at its open-room limit.
          </li>
          <li>
            Confirm the move. Join codes stay the same. Manage the rooms from your organization&rsquo;s
            console afterwards; they no longer belong to your anonymous Zoom identity.
          </li>
        </ol>

        <h3>Running the room from another screen</h3>
        <p>
          Presenting turns the panel into the wall, so the call sees exactly what the panel shows.
          To launch surveys or approve questions while you present, select{" "}
          <strong>Get admin link</strong> in the <strong>Admin link</strong> card at the bottom of the
          panel before you present.
          Paste the link into a browser on your second screen or your phone and select{" "}
          <strong>Open host controls</strong>. The link works once, within 10 minutes, and gives
          that browser your host controls for 6 hours. Anyone with it can run your room, so open
          it only on your own devices and never post it in the meeting chat; getting a new link
          cancels the old one. To leave the wall, move your pointer over it and select{" "}
          <strong>Stop presenting</strong>.
        </p>

        <h3>If you are taking part</h3>
        <ol>
          <li>
            Accept the invitation the host sends, or select <strong>Apps</strong> and open{" "}
            <strong>AskOne</strong>. If someone is already presenting a room, your panel asks the
            meeting which room that is and joins it by itself &mdash; you do not need the code.
          </li>
          <li>
            Type a question and select <strong>Ask</strong>. Upvote anyone else&rsquo;s question
            with the control beside it, and select it again to take your vote back. One vote per
            person per question.
          </li>
          <li>
            Setting a display name is optional; leave it empty to stay anonymous. Names are screened
            before anyone sees them.
          </li>
          <li>
            Answer any live survey shown above the questions. Survey answers are final once
            submitted.
          </li>
          <li>
            With AI moderation, the AI reads your question before anyone else sees it. It appears
            once the AI passes it; if the AI hides it, you see &ldquo;Not accepted in this
            room.&rdquo; beside it; anything the AI is unsure about waits for the host. With human
            moderation, every question waits. You can see your own waiting question; nobody else can
            until it is approved.
          </li>
        </ol>
        <ProseBox>
          <p>
            <strong>
              If the panel says &ldquo;Turn cookies on to join this room.&rdquo;
            </strong>{" "}
            AskOne stores one cookie so that a refresh keeps you the same participant &mdash;
            otherwise every action would look like a new person and one vote could be counted twice.
            It holds a random value and nothing about you. Without it the room cannot admit you.
          </p>
        </ProseBox>

        <h2>What the app can and cannot see</h2>
        <ul>
          <li>
            <strong>One permission.</strong> <code>zoomapp:inmeeting</code>, and nothing else. No
            meeting details, no recording, no participant list, no user profile, no calendar, no
            chat.
          </li>
          <li>
            <strong>No meeting content or identifier is stored.</strong> To recognise a host who
            starts rooms without an account, AskOne stores a keyed hash of the Zoom user ID,
            never the ID itself. Daily keyed hashes limit starts by user and IP address and are
            cleared after the UTC day ends. Questions belong to the room, and the room belongs
            to its workspace; no record links it to a Zoom meeting.
          </li>
          <li>
            <strong>Participants stay anonymous.</strong> A participant is a random token held in a
            cookie, and only a hash of it reaches our database. No email address and no IP address
            is stored against a question or a vote.
          </li>
          <li>
            <strong>Four Zoom features are used, and one value passes through them:</strong>{" "}
            sharing the app to the meeting, inviting participants to open it, and sending and
            receiving a message carrying the public room code &mdash; the same code the wall is
            already showing the room.
          </li>
        </ul>
        <p>
          The full account of what is stored and for how long is in the{" "}
          <Link href="/privacy">Privacy Policy</Link>.
        </p>

        <h2>Removing the app</h2>
        <ol>
          <li>
            Open the <strong>Zoom App Marketplace</strong>, select <strong>Manage</strong>, then{" "}
            <strong>Added Apps</strong>.
          </li>
          <li>
            Find <strong>AskOne</strong> and select <strong>Remove</strong>, then confirm.
          </li>
          <li>
            AskOne disappears from your Apps panel. Nothing else about your Zoom account changes,
            and there is no access token for us to revoke, because we were never issued one.
          </li>
        </ol>
        <ProseBox>
          <p>
            <strong>Rooms kept in an AskOne organization remain there when you remove the app.</strong>
            They remain reachable at <Link href="/">{HOST}</Link>. Temporary rooms started
            without an account follow the automatic closure and deletion below, including if
            you remove the app. Removal does not send AskOne a deletion request.
          </p>
        </ProseBox>

        <h2>Deleting your data</h2>
        <ZoomRetention />
        <p>
          For organization rooms, including rooms you kept from Zoom, closing stops people joining,
          asking and voting; it does not delete anything, and
          the room can be reopened. Deleting your workspace deletes everything under it immediately.
          Room data carries a retention date of <strong>30 days after the room is closed</strong>{" "}
          &mdash; and we are straight about the gap in our{" "}
          <Link href="/privacy">Privacy Policy</Link>: the scheduled job that sweeps expired organization rooms
          is not running yet, so in the meantime we delete on request, promptly.{" "}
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
            <strong>
              &ldquo;Enter a six-character room code or an AskOne room link.&rdquo;
            </strong>{" "}
            The code was not recognised. Codes are six characters; check you are reading the one
            from the room you meant.
          </li>
          <li>
            <strong>&ldquo;This room isn&rsquo;t open.&rdquo;</strong> No room answers to that
            code. Check the six characters against the screen at the front of the room. A room
            that has been <em>closed</em> does not give you this &mdash; it opens and says it is
            closed.
          </li>
          <li>
            <strong>&ldquo;This room hasn&rsquo;t opened yet.&rdquo;</strong> The code is right,
            but the room has been prepared rather than opened, so it admits nobody. Open it from
            the console at <Link href="/">{HOST}</Link>.
          </li>
          <li>
            <strong>
              &ldquo;Sharing did not finish. Check the meeting&rsquo;s sharing permissions and try
              again.&rdquo;
            </strong>{" "}
            Sharing and inviting are host abilities in Zoom. If your account may not share its
            screen or invite participants to an app, AskOne cannot do it on your behalf.
          </li>
          <li>
            <strong>&ldquo;Update Zoom to use AskOne in this meeting.&rdquo;</strong> Your desktop
            client is older than the SDK the app needs. Update Zoom.
          </li>
          <li>
            <strong>The panel shows a closed room and none of your host controls.</strong> The
            panel did not recognise you as the room&rsquo;s host. Zoom identifies you to AskOne
            when you open it from <strong>Apps</strong>, and AskOne remembers that for{" "}
            {ZOOM_HOST_COOKIE_MAX_AGE / 3600} hours. Select <strong>Back to start</strong>; if
            that screen offers no <strong>Start Q&amp;A</strong>, close AskOne and open it again
            from <strong>Apps</strong>.
          </li>
          <li>
            <strong>&ldquo;{OUTSIDE_ZOOM}&rdquo;</strong>{" "}
            The panel was opened outside a Zoom meeting, for example on your second screen, where
            there is no meeting to share with. Present from the Apps panel in a meeting, or copy the
            wall&rsquo;s address shown under that sentence and open it in a browser on the screen
            your audience can see.
          </li>
        </ul>

        <h2>Support</h2>
        <p>
          {COMPANY.name}, {ADDRESS_LINE}
          {CONTACT_EMAIL ? (
            <>
              {" "}
              &mdash; <a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a>
            </>
          ) : null}
          .
        </p>

      </Prose>
    </>
  );
}
