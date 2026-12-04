import type { Metadata } from "next";
import Link from "next/link";
import { Prose, ProseBox, ProseMeta } from "@/components/kit";
import { ADDRESS_LINE, COMPANY } from "@/lib/legal";
import { ZoomRetention } from "@/components/ZoomRetention";
import { ZOOM_HANDOFF_MAX_AGE, ZOOM_KEEP_ACTION } from "@/lib/zoom-policy";
import { MARKETPLACE_LISTINGS } from "@/lib/marketplace";
import { siteHost } from "@/lib/site-url";

/* The host a reader types or sees: `askone.org` in production, the hosted
   development site's own on that site (`2026-12-04`). */
const HOST = siteHost();

const GUIDE_SUMMARY =
  "How to add, use and remove the AskOne plugin for ChatGPT: live Q&A and polls your audience answers from their phones.";

/** Bump when the instructions change, not when the file does (see /docs/zoom). */
const GUIDE_UPDATED = "9 November 2026";

export const metadata: Metadata = {
  title: "AskOne for ChatGPT",
  alternates: { canonical: "/docs/chatgpt" },
  description: GUIDE_SUMMARY,
};

const CONTACT_EMAIL = process.env.NEXT_PUBLIC_LEGAL_CONTACT_EMAIL || "";

/** The support page the ChatGPT plugin listing points at, written for a
 *  reviewer as much as for a host. Like /docs/zoom it is out of the nav, footer
 *  and sitemap; the docs index, /support and two guides link it, and its first
 *  step links the published plugin. The tools it describes are the ones
 *  `src/lib/chatgpt-plugin.ts` declares, pinned by
 *  `tests/unit/docs-chatgpt.test.ts`. Anonymous-room retention is the shared
 *  statement privacy and terms publish. */
export default function ChatGptDocsPage() {
  return (
    <>
      <Prose>
        <h1>AskOne for ChatGPT</h1>
        <ProseMeta>Last updated {GUIDE_UPDATED}</ProseMeta>

        <p>
          AskOne is live audience Q&amp;A and polling. The AskOne plugin lets you create a room or a
          poll from a ChatGPT conversation and share a link: your audience opens it on their phones,
          asks questions anonymously, upvotes and answers polls, with no account and no app. This
          guide covers adding the plugin, using it, and removing it.
        </p>

        <h2>Adding the plugin</h2>
        <ol>
          <li>
            Open <a href={MARKETPLACE_LISTINGS.chatgpt.url}>AskOne in the {MARKETPLACE_LISTINGS.chatgpt.marketplace}</a>,
            or in ChatGPT open <strong>Plugins</strong> and search for <strong>AskOne</strong>.
          </li>
          <li>Open its listing and add it. No AskOne account or sign-in is needed.</li>
          <li>Ask for what you need in any conversation, or mention AskOne by name.</li>
        </ol>

        <h2>What you can ask for</h2>
        <ul>
          <li>
            <strong>A live Q&amp;A room</strong> &mdash; for example &ldquo;Create an anonymous
            Q&amp;A for my webinar tomorrow&rdquo;. You get three links: one to share with your
            audience, a projector page to show on a screen or in a screen share, and a private link
            to your host controls.
          </li>
          <li>
            <strong>A poll, quiz, rating or word cloud</strong> &mdash; for example &ldquo;Make a
            quick poll: pizza or sushi on Friday?&rdquo;. It goes live straight away in your open
            room, or in a new one, which also takes questions. Ask again for each further question.
          </li>
          <li>
            <strong>Results</strong> &mdash; &ldquo;How did my poll go?&rdquo; returns the survey
            results and the answered and approved questions from your latest room, so ChatGPT can summarise
            them or draft a FAQ.
          </li>
          <li>
            <strong>Closing a room</strong> &mdash; &ldquo;Close my Q&amp;A room&rdquo; stops new questions,
            votes and answers. ChatGPT asks you to confirm first, because a closed room cannot be
            reopened; its questions stay readable until it is deleted.
          </li>
          <li>
            <strong>A new host link</strong> &mdash; each host-controls link works once, within{" "}
            {ZOOM_HANDOFF_MAX_AGE / 60} minutes. Ask for a new one whenever you need it.
          </li>
        </ul>

        <h2>Running the session</h2>
        <ul>
          <li>
            Every question is screened by AI before anyone sees it. Questions it is unsure about
            wait for you to approve or hide them in your host controls.
          </li>
          <li>
            In the host controls you can also run and close polls and close the room. Open the
            projector page on the screen your audience can see.
          </li>
          <li>
            You can have one open room at a time. If you ask for a new room while one with questions
            or polls is open, ChatGPT offers to close it first; an empty open room is simply reused.
          </li>
        </ul>

        <h2>What the plugin can and cannot see</h2>
        <p>
          ChatGPT sends AskOne an anonymized identifier that OpenAI creates for this plugin, not
          your name, email address or OpenAI account, and only what each request needs: a room
          name, or a poll&rsquo;s question and choices. AskOne does not receive your conversation.
          Results returned to ChatGPT contain question text and vote counts, never participants&rsquo;
          names. The details are in our <Link href="/privacy">Privacy Policy</Link>.
        </p>

        <h2>Removing the plugin</h2>
        <ol>
          <li>In ChatGPT&rsquo;s settings, open the plugins you have added.</li>
          <li>Select <strong>AskOne</strong> and remove it.</li>
        </ol>
        <ProseBox>
          <p>
            Removing the plugin does not send AskOne a deletion request. Rooms you started follow
            the automatic closure and deletion below. Rooms you kept in an AskOne organization stay
            there, at <Link href="/">{HOST}</Link>.
          </p>
        </ProseBox>

        <h2>Keeping and deleting your data</h2>
        <ZoomRetention />
        <p>
          To keep a room, open your host controls and choose <strong>{ZOOM_KEEP_ACTION}</strong>.
          To have rooms deleted sooner, close them from the host controls or{" "}
          {CONTACT_EMAIL ? (
            <>
              write to <a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a>.
            </>
          ) : (
            <>write to the postal address under Support.</>
          )}
        </p>

        <h2>Terms</h2>
        <p>
          Asking the plugin to create a room or a poll accepts our <Link href="/terms">Terms</Link>{" "}
          and <Link href="/privacy">Privacy Policy</Link>. The host of a room is responsible for
          what is shown in it.
        </p>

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
