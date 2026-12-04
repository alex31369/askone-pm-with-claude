import type { Metadata } from "next";
import Link from "next/link";
import { DocsGuide } from "@/components/DocsGuide";
import { docsEntry } from "@/lib/docs";
import { MAX_PREPARED_ROOMS, MAX_ROOM_NAME } from "@/lib/limits";
import { MODERATION_CHOICES } from "@/lib/moderation-copy";
import { FREE, PREMIUM } from "@/lib/plan";
import { DEFAULT_ROOM_NAME } from "@/lib/room-request";
import { siteHost } from "@/lib/site-url";

/* The host a reader types or sees: `askone.org` in production, the hosted
   development site's own on that site (`2026-12-04`). */
const HOST = siteHost();

const GUIDE = docsEntry("/docs/open-a-room");

export const metadata: Metadata = {
  title: GUIDE.title,
  alternates: { canonical: GUIDE.href },
  description: GUIDE.summary,
};

const rooms = (count: number) => `${count} open ${count === 1 ? "room" : "rooms"}`;

/** Every control named here is a label in `OpenRoomForm.tsx`, `room-actions.ts`
 *  or `HostRooms.tsx`, pinned by `tests/unit/docs-open-a-room.test.ts`. The
 *  numbers come from the constants the transactions enforce, and the three
 *  moderation sentences from the module the New room form renders. */
export default function OpenARoomPage() {
  return (
    <DocsGuide entry={GUIDE}>
      <p>
        A room is one session&rsquo;s Q&amp;A: a six-character join code, a link your audience opens
        on their phones, and a console where you run it. This guide covers signing in, creating a
        room, and opening it now or later.
      </p>

      <h2>Sign in and your organization</h2>
      <ol>
        <li>
          At <Link href="/">{HOST}</Link>, choose <strong>Start free</strong> to create an
          account, or <strong>Sign in</strong> if you have one.
        </li>
        <li>
          The first time you sign in, AskOne asks you to create an organization, or to choose one you
          have been invited to. Your rooms, your plan and your team belong to the organization; if
          you run sessions alone, you are its only member.
        </li>
        <li>
          You land on <strong>Rooms</strong>, which lists the organization&rsquo;s rooms under{" "}
          <strong>Live</strong>, <strong>Upcoming</strong> and <strong>Past</strong>.
        </li>
      </ol>
      <p>
        Administrators create, open and close rooms. Moderators see the same rooms and run their
        questions and surveys; see <Link href="/docs/moderation">Moderation</Link>.
      </p>

      <h2>Create a room</h2>
      <ol>
        <li>Select <strong>New room</strong>.</li>
        <li>
          Under <strong>Name</strong>, name the room, in up to {MAX_ROOM_NAME} characters. Your
          audience sees it at the top of the room. Left empty, the room is called
          &ldquo;{DEFAULT_ROOM_NAME}&rdquo;.
        </li>
        <li>
          <strong>Starts (optional)</strong> takes a date and time. It is shown with the room as
          information only: a room never opens by itself.
        </li>
        <li>
          Under <strong>Moderation</strong>, choose who reads questions before the room sees them.{" "}
          <strong>AI moderation</strong> is selected for you; the three choices are below.
        </li>
        <li>
          Choose <strong>Open now</strong> to take questions straight away, or{" "}
          <strong>Save as upcoming</strong> to prepare the room for later. Entering a start time
          makes Save as upcoming the default button.
        </li>
      </ol>
      <ul>
        {MODERATION_CHOICES.map(choice => (
          <li key={choice.mode}>
            <strong>{choice.title}</strong> &mdash; {choice.hint}
          </li>
        ))}
      </ul>
      <p>
        The room then opens on its console: the join code and link, the questions, the surveys,
        and <strong>Room settings</strong>, where an administrator can change the name, the
        moderation and the room&rsquo;s description at any time. The description is for the people
        who run the room; the audience does not see it.
      </p>

      <h2>Prepare a room for later</h2>
      <p>
        An upcoming room already has its code, link and QR code, so you can put them on a slide or
        in an invitation. Nobody can join yet: the link says &ldquo;This room hasn&rsquo;t opened
        yet&rdquo;, with the start time if you set one, and switches to the room by itself once it
        opens. In the meantime you can edit its details and draft its surveys.
      </p>
      <p>
        When the session starts, open the room&rsquo;s console and select <strong>Open now</strong>.
        An upcoming room you no longer need can be deleted: <strong>Delete room</strong> is in the
        room&rsquo;s <strong>&hellip;</strong> menu, asks you to confirm, and removes its draft
        surveys too. Only upcoming rooms can be deleted.
      </p>
      <p>
        An organization can hold up to {MAX_PREPARED_ROOMS} upcoming rooms. They do not count toward
        the open-room limit below.
      </p>

      <h2>How many rooms can be open</h2>
      <ul>
        <li>
          <strong>{FREE.planName}</strong>: {rooms(FREE.openRoomLimit)} at a time.
        </li>
        <li>
          <strong>{PREMIUM.planName}</strong>: up to {rooms(PREMIUM.openRoomLimit)} at a time.
        </li>
      </ul>
      <p>
        When every open slot is in use, Open now is unavailable until you close a room. Closed
        rooms do not count, and you can reopen one later when a slot is free. Every plan includes
        Q&amp;A, surveys, the projector, moderation and moderators; plans differ in capacity and
        branding, and belong to the organization rather than to a person. See{" "}
        <Link href="/pricing">Pricing</Link>, and{" "}
        <Link href="/docs/invite-participants">Invite participants</Link> for how many people each
        room admits.
      </p>
      <p>
        You can also start a temporary room without an account, from{" "}
        <Link href="/docs/zoom">Zoom</Link> or <Link href="/docs/chatgpt">ChatGPT</Link>.
      </p>
    </DocsGuide>
  );
}
