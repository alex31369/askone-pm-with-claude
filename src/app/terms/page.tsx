import type { Metadata } from "next";
import Link from "next/link";
import { Prose, ProseBox, ProseMeta } from "@/components/kit";
import { ADDRESS_LINE, COMPANY, LEGAL_UPDATED } from "@/lib/legal";
import { ZoomRetention } from "@/components/ZoomRetention";
import { ZOOM_KEEP_ACTION } from "@/lib/zoom-policy";

const TERMS_SUMMARY = "The agreement between you and HURYN Sp. z o.o. for using AskOne.";

export const metadata: Metadata = {
  title: "Terms of Use",
  alternates: { canonical: "/terms" },
  description: TERMS_SUMMARY,
};

const CONTACT_EMAIL = process.env.NEXT_PUBLIC_LEGAL_CONTACT_EMAIL || "";

/** Terms of Use. Short on purpose: every clause here is one we would actually
 *  enforce, and the product's real obligations — what we store, how long, and
 *  what you can demand back — live in the privacy policy where they belong. */
export default function TermsPage() {
  return (
    <>
      <Prose>
        <h1>Terms of Use</h1>
        <ProseMeta>Last updated {LEGAL_UPDATED}</ProseMeta>

        <p>
          These terms are the agreement between you and <strong>{COMPANY.name}</strong>,{" "}
          {ADDRESS_LINE} (KRS {COMPANY.krs}, NIP {COMPANY.nip}, REGON {COMPANY.regon}) —
          &ldquo;we&rdquo; — for your use of AskOne. By opening a room or joining one, you accept
          them.
        </p>

        <h2>1. What AskOne is</h2>
        <p>
          A live question-and-answer tool. A host opens a room and gets a join code; an
          audience opens the link and asks and upvotes questions without an account. Whoever opens
          an organization room chooses whether questions are held for approval first. Rooms started inside Zoom, Google Meet or Google Slides, or from ChatGPT, without an AskOne account always use AI moderation.
        </p>

        <h2>2. Accounts</h2>
        <ul>
          <li>
            You need an account to manage organization rooms. Inside Zoom, Start Q&amp;A lets
            you open and moderate your own temporary rooms without an AskOne account, where the
            feature is available. You can also start temporary rooms with your Google account in
            Google Meet or Google Slides, or with the AskOne plugin in ChatGPT. You do not need an
            account to take part in any room.
          </li>
          <li>
            Keep your sign-in credentials to yourself. You are responsible for what happens under
            your account.
          </li>
          <li>
            An organization&rsquo;s administrator decides who joins it and what role they hold, and
            is responsible for the rooms that organization runs.
          </li>
          <li>You must be at least 16, or have your guardian&rsquo;s permission.</li>
        </ul>
        <p>
          Selecting Start Q&amp;A, signing in with Google in the Google Meet add-on, or asking the AskOne
          plugin in ChatGPT to create a room or a poll, accepts these terms and the linked Privacy
          Policy. Your Zoom, Google or ChatGPT identity lets you find your temporary rooms again; it does not give you an AskOne
          membership. Choose {ZOOM_KEEP_ACTION}, create an account or sign in, choose an
          organization you may manage, and confirm to retain them there. Keeping moves all your remaining rooms, including closed ones;
          if the organization is at its open-room limit, an incoming open room will be closed.
        </p>

        <h2>3. Your content</h2>
        <p>
          Questions and display names belong to whoever wrote them. We do not rewrite them. You
          grant us only the permission we need to run the service: to store, display and transmit
          that content to the room it was written for, and to send it to the processors named in
          our privacy policy for the screening described in section 4.
        </p>
        <p>
          <strong>Questions are public within their room.</strong> Anyone holding the join code can
          read the approved queue, and the projector view shows it on a wall. Do not put anything in
          a question you would not want read out.
        </p>

        <h2>4. Moderation, and who answers for it</h2>
        <p>
          In organization rooms, moderation is a choice: the workspace chooses when it
          creates a room, and may change it at any time afterwards. Manual moderation holds a question
          until an administrator or moderator approves it. AI moderation classifies it first and
          holds uncertain questions, and any using a word on our short list of known offensive words, for a person; model rejections remain reversible by a moderator.
          With moderation off, every question is visible the moment it is asked. Turning moderation off makes the questions already waiting
          visible to everyone in the room, including on the projector; turning it on holds only new
          questions and leaves what has already been approved visible. Automated moderation can make
          mistakes; the workspace that owns a room is responsible for what is
          shown in it, whether or not it approves questions first, including any decision to reject
          a question or ban a participant.
        </p>
        <p>
          In anonymous Zoom, Google Meet, Google Slides and ChatGPT rooms, the host can approve or hide waiting questions in the host controls.
          Questions also wait when the AI allowance is reached or the provider is unavailable.
          The host is responsible for what is shown in their room, just as an organization is
          responsible for its rooms.
        </p>
        <p>
          <strong>Display names are screened in every room</strong>, whatever moderation the
          workspace chose, before a name can appear. A name containing a word on our short list of
          known offensive words, an uncertain result, or a check we cannot reach simply refuses
          that name and you may try another. A confident finding that a name
          is offensive or insulting removes your existing display names in that workspace and prevents
          naming there for 24 hours. Our privacy policy says what is sent and to
          whom.
        </p>
        <p>
          We may remove content or suspend an account that breaks these terms or the law, and we
          will say why when we can.
        </p>

        <h2>5. What you may not do</h2>
        <ul>
          <li>Break the law, or use AskOne to harass, threaten or defame anyone.</li>
          <li>Post someone else&rsquo;s personal data, or content you have no right to post.</li>
          <li>
            Attempt to reach a room, workspace or account that is not yours, or to work around a
            ban, a plan limit or a rate limit.
          </li>
          <li>
            Attack the service — flooding, scraping at scale, probing for vulnerabilities without
            our written permission, or interfering with anyone else&rsquo;s session.
          </li>
          <li>Resell AskOne or present it as your own product.</li>
        </ul>

        <h2>6. Plans and payment</h2>
        <ul>
          <li>
            The Free plan allows <strong>one open room at a time and up to 100 participants</strong>{" "}
            in it. No card is required, and it does not expire.
          </li>
          <li>
            The Premium plan allows <strong>up to 10 rooms open at once and up to 1,000
            participants</strong> per room.
          </li>
          <li>
            AI moderation is included on every plan, within fair use. If its daily allowance is
            reached or the provider is unavailable, new questions wait for a person instead of
            appearing without review.
          </li>
          <li>
            Subscriptions are billed by Clerk through Stripe. We never see your card details. Prices
            shown on the <Link href="/pricing">pricing page</Link> come from that system and are
            what you will be charged.
          </li>
          <li>
            We issue an invoice for every payment. It appears on the organization&rsquo;s Invoices
            page once it is issued, and the organization&rsquo;s administrators can download it as a
            PDF. An invoice uses the billing details saved when it is issued; an
            administrator can ask for the buyer details on an issued invoice to be corrected while
            it can still be corrected.
          </li>
          <li>
            Cancel at any time; the plan runs to the end of the period you paid for. Statutory
            consumer withdrawal rights are unaffected.
          </li>
          <li>
            If we change a price we will tell you before it applies to you, and you may cancel
            instead.
          </li>
        </ul>

        <h2>7. Keeping your data</h2>
        <p>
          Closing an organization room stops participation; it does not delete anything. Its data
          carries a retention date of 30 days after it closes; this also applies to rooms kept
          from Zoom, Google Meet, Google Slides or ChatGPT. Export what you need before then. Scheduled deletion of expired organization
          rooms is not running yet; we delete on request in the meantime. The detail — including what
          does and does not yet happen automatically — is in the{" "}
          <Link href="/privacy">Privacy Policy</Link>.
        </p>
        <ZoomRetention />

        <h2>8. Availability</h2>
        <p>
          We work to keep AskOne up but do not promise uninterrupted service on any plan, and we may
          take it down for maintenance. There is no service level agreement unless we have signed
          one with you.
        </p>

        <h2>9. Liability</h2>
        <ProseBox>
          <p>
            AskOne is provided as it is. To the extent the law allows, we are not liable for
            indirect or consequential loss, lost profits, or lost data. Our total liability in any
            twelve-month period is limited to what you paid us in that period. Nothing here limits
            liability for death or personal injury caused by negligence, for intentional harm, or
            any other liability that cannot be limited under Polish law — and if you are a consumer,
            your statutory rights are unaffected.
          </p>
        </ProseBox>

        <h2>10. Ending it</h2>
        <p>
          You may stop using AskOne at any time and ask us to delete your account. We may suspend or close an
          account that breaks these terms. On closure, room data is deleted in line with the privacy
          policy.
        </p>

        <h2>11. Law and disputes</h2>
        <p>
          Polish law governs these terms, and the courts of Warsaw have jurisdiction. If you are a
          consumer, this does not deprive you of the protection of the mandatory law of the country
          you live in, and you may bring proceedings where you live.
        </p>

        <h2>12. Changes</h2>
        <p>
          We may update these terms. The date at the top changes with them, and we notify
          administrators and moderators of material changes by email. Continuing to use AskOne after that means you accept them.
        </p>

        <h2>13. Contact</h2>
        <p>
          {COMPANY.name}, {ADDRESS_LINE}
          {CONTACT_EMAIL ? (
            <>
              {" "}
              — <a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a>
            </>
          ) : null}
          .
        </p>

      </Prose>
    </>
  );
}
