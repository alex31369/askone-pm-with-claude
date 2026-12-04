import type { Metadata } from "next";
import Link from "next/link";
import { Prose, ProseMeta } from "@/components/kit";
import { ADDRESS_LINE, COMPANY } from "@/lib/legal";
import { ISSUE_TRACKER_URL, STATUS_PAGE_URL } from "@/lib/status-page";

const SUPPORT_SUMMARY = "How to get help with AskOne: contact details, setup guides, service status and data requests.";

/** Bump when the contact routes change, not when the file does. */
const SUPPORT_UPDATED = "6 November 2026";

export const metadata: Metadata = {
  title: "Support",
  alternates: { canonical: "/support" },
  description: SUPPORT_SUMMARY,
};

const CONTACT_EMAIL = process.env.NEXT_PUBLIC_LEGAL_CONTACT_EMAIL || "";

/** The customer-support page the ChatGPT plugin listing requires (`supportURL`),
 *  and the Support link of the Google Workspace Marketplace listing for Meet
 *  (read off the public listing, `2026-10-09`), so it links that add-on's
 *  guide too. The general one for everybody else: where to write, where the
 *  guides are, and where to look first when something is down. It promises no
 *  response time, because none is staffed. */
export default function SupportPage() {
  return (
    <>
      <Prose>
        <h1>Support</h1>
        <ProseMeta>Last updated {SUPPORT_UPDATED}</ProseMeta>

        <h2>Contact us</h2>
        <p>
          {CONTACT_EMAIL ? (
            <>
              Write to <a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a>. Include the room&rsquo;s
              six-character code if your question is about a room, and where you use AskOne: in a
              browser, in Zoom, in Google Meet, in Google Slides or in ChatGPT.
            </>
          ) : (
            <>
              Write to {COMPANY.name}, {ADDRESS_LINE}. Include the room&rsquo;s six-character code if
              your question is about a room, and where you use AskOne: in a browser, in Zoom, in
              Google Meet, in Google Slides or in ChatGPT.
            </>
          )}
        </p>

        <h2>Report a bug or suggest a feature</h2>
        <p>
          Open an issue in our{" "}
          <a href={ISSUE_TRACKER_URL} target="_blank" rel="noopener noreferrer">
            public issue tracker
          </a>{" "}
          on GitHub. Issues are public, so leave out personal data and anything you would not want
          others to read; for anything private, write to us instead.
        </p>

        <h2>Guides</h2>
        <ul>
          <li>
            <Link href="/docs">Documentation</Link> &mdash; every guide: rooms, participants, surveys,
            moderation, results, data retention and the MCP server.
          </li>
          <li>
            <Link href="/docs/chatgpt">AskOne for ChatGPT</Link> &mdash; adding, using and removing the
            plugin.
          </li>
          <li>
            <Link href="/docs/zoom">AskOne for Zoom</Link> &mdash; adding, using and removing the Zoom app.
          </li>
          <li>
            <Link href="/docs/meet">AskOne for Google Meet</Link> &mdash; adding, using and removing the
            Meet add-on.
          </li>
          <li>
            <Link href="/docs/slides">AskOne for Google Slides</Link> &mdash; starting Q&amp;A and
            inserting or updating a join slide.
          </li>
        </ul>

        <h2>Is AskOne down?</h2>
        <p>
          Check our{" "}
          <a href={STATUS_PAGE_URL} target="_blank" rel="noopener noreferrer">
            status page
          </a>{" "}
          first. It shows whether the service is up and is updated automatically.
        </p>

        <h2>Your data</h2>
        <p>
          To ask what we hold about you, or to have it corrected or deleted, use the contact above.
          What we store, for how long, and your rights are in our{" "}
          <Link href="/privacy">Privacy Policy</Link>; the rules for using AskOne are in our{" "}
          <Link href="/terms">Terms</Link>.
        </p>

        <h2>Company</h2>
        <p>
          {COMPANY.name}, {ADDRESS_LINE}.
        </p>
      </Prose>
    </>
  );
}
