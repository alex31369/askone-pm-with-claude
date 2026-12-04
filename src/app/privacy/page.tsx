import type { Metadata } from "next";
import Link from "next/link";
import { Prose, ProseBox, ProseMeta } from "@/components/kit";
import { ADDRESS_LINE, COMPANY, DPA, LEGAL_UPDATED } from "@/lib/legal";
import { MCP_CALL_RETENTION_MONTHS } from "@/lib/mcp-call-policy";
import { VISITOR_COOKIE, VISITOR_COOKIE_MAX_AGE } from "@/lib/visitor-token";
import { ZoomRetention } from "@/components/ZoomRetention";
import { MEET_HOST_COOKIE, MEET_HOST_COOKIE_MAX_AGE, MEET_NONCE_COOKIE, MEET_NONCE_MAX_AGE, ZOOM_HANDOFF_COOKIE, ZOOM_HANDOFF_MAX_AGE, ZOOM_HOST_COOKIE, ZOOM_HOST_COOKIE_MAX_AGE,
  ZOOM_KEEP_TICKET_MAX_AGE } from "@/lib/zoom-policy";

const PRIVACY_SUMMARY =
  "What AskOne stores, why, for how long, and the rights you have over it under the GDPR.";

export const metadata: Metadata = {
  title: "Privacy Policy",
  alternates: { canonical: "/privacy" },
  description: PRIVACY_SUMMARY,
};

const CONTACT_EMAIL = process.env.NEXT_PUBLIC_LEGAL_CONTACT_EMAIL || "";
const COOKIE_DAYS = VISITOR_COOKIE_MAX_AGE / 86_400;

/** The privacy policy.
 *
 *  Every factual claim here is checked against the code that makes it true —
 *  the tables in `supabase/migrations/`, the cookie in `src/lib/visitor-token.ts`,
 *  the analytics script in `src/components/Clarity.tsx`. A policy that
 *  described a product we had not built would be the most expensive kind of
 *  lie, so where something is not yet automatic it says so. */
export default function PrivacyPage() {
  return (
    <>
      <Prose>
        <h1>Privacy Policy</h1>
        <ProseMeta>Last updated {LEGAL_UPDATED}</ProseMeta>

        <p>
          This policy explains what AskOne stores, why, for how long, and what you can ask us to do
          about it. It is written to be checked: everything below describes what the software
          actually does.
        </p>

        <h2>Who is responsible</h2>
        <ProseBox>
          <p>
            <strong>{COMPANY.name}</strong>
            <br />
            {ADDRESS_LINE}
            <br />
            KRS {COMPANY.krs} · NIP {COMPANY.nip} · REGON {COMPANY.regon}
          </p>
          {CONTACT_EMAIL && (
            <p>
              Data protection enquiries: <a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a>
            </p>
          )}
        </ProseBox>
        <p>
          {COMPANY.name} is the <strong>controller</strong> for the data described here. We have not
          appointed a Data Protection Officer; we are not required to.
        </p>

        <h2>The people AskOne knows about</h2>
        <p>
          <strong>Administrators and moderators</strong> sign in and run rooms.{" "}
          <strong>Participants</strong> do not: they open a link on a phone, ask and vote, and never
          create an account. <strong>Hosts inside Zoom, Google Meet or Google Slides</strong>, and <strong>people using the
          AskOne plugin in ChatGPT</strong>, can also start a room without an AskOne account. We hold
          different things about each.
        </p>

        <h2>If you are a participant</h2>
        <p>
          We do not know who you are, and we have no way to find out. When you open a room that is
          accepting participation, your browser is given one cookie containing a random number.
          Nothing about you is written to our database at that moment. The first time you ask, vote,
          answer a survey or set a name, we store the <strong>SHA-256 hash</strong> of that number —
          never the number itself — as the only handle we have on you.
        </p>
        <ul>
          <li>
            <strong>That hash</strong>, so the same phone is the same participant when you reload:
            it is what makes your question yours and stops one person voting twice.
          </li>
          <li>
            <strong>A display name</strong>, only if you type one. Leave it empty and you stay a
            guest.
          </li>
          <li>
            <strong>The questions you ask</strong>, stored exactly as you typed them, and{" "}
            <strong>which questions you upvoted</strong>.
          </li>
          <li>
            <strong>The survey answer you pick</strong>, if the host runs a survey — one answer per
            survey, held against the same hash so the room counts each phone once and can show you
            what you chose.
          </li>
          <li>
            <strong>When you first joined a room and when you were last seen in it</strong>, which
            is how the host&rsquo;s screen shows how many people are in the room now.
          </li>
        </ul>
        <p>
          We do <strong>not</strong> store your email address, any name beyond the display name you
          choose, your IP address, or any
          identifier from your device. The hash cannot be reversed, so it connects you to no person
          and to nothing you do outside AskOne — not for us, and not for anyone who obtained a copy
          of our database.
        </p>
        <p>
          It is, though, the <strong>same hash in every room you act in from that browser</strong>:
          one cookie covers every room you open on AskOne directly. That is deliberate — it is what lets a ban reach every
          room owned by the workspace that issued it, instead of being shrugged off by opening the
          next room. It also means the rooms you have acted in can be linked to one another by
          anyone reading the database directly — though a room you only read leaves no record of you
          at all. Clear the cookie and you are a new participant in every room you open that way;
          the meeting-app cookie described below is a separate identity, and clearing one does not
          touch the other.
        </p>
        <p>
          <strong>Legal basis:</strong> our legitimate interest (Art. 6(1)(f) GDPR) in running a
          question queue that works — one vote per person, one survey answer per phone, questions
          that stay attached to whoever asked them, and moderation that can be enforced. This is the minimum that makes the
          feature possible.
        </p>
        <p>
          If the room uses <strong>AI moderation</strong>, we send the question text together with
          the room&rsquo;s name and description to <strong>OpenRouter</strong>, which passes it to
          <strong>TypeSafe</strong> for classification. We send no participant identifier, cookie
          or IP address with it. A question using a word on our short list of offensive words the AI is known to miss
          is sent nowhere and waits for a moderator instead. A person running the room can review and reverse a rejection.
        </p>
        <p>
          If you choose a <strong>display name</strong>, we first compare it with a short list of
          offensive words our AI check is known to miss; a match is refused and sent nowhere.
          Otherwise we send that name by itself to OpenRouter and TypeSafe before it can appear. This check runs in every room, whatever question
          moderation the administrator selected. We send no room name, description, participant
          identifier, cookie or IP address with the name. A confident finding that a name is offensive or insulting removes
          your existing display names in that workspace and prevents naming there for 24 hours;
          a list match, an uncertain result or a provider failure only refuses that attempt.
        </p>

        <h2>If you are an administrator or a moderator</h2>
        <p>
          Your account — email address, name, password or social login, and your organization
          memberships — is held by <strong>Clerk</strong>, our authentication provider. Our own
          database stores only your <strong>Clerk user or organization identifier</strong>, so that
          rooms can belong to somebody; when you connect an AI assistant to AskOne by signing in,
          the API usage log described under Analytics records the same identifiers. We read your
          name and email from Clerk when a page needs to show them; we never copy them into our
          database.
        </p>
        <p>
          When an administrator or a moderator bans a participant, we record who did it, as their
          Clerk
          identifier, together with the ban.
        </p>
        <p>
          <strong>Legal basis:</strong> performance of a contract (Art. 6(1)(b) GDPR) — you asked us
          to run rooms for you.
        </p>

        <h2 id="invoices">Invoices and billing details</h2>
        <p>
          We issue an invoice for every payment for a paid plan. An administrator can save the
          organization&rsquo;s billing details on its Invoices page: whether the buyer is a company
          or an individual, its name, address, postal code, city and country, and optionally a VAT
          ID. For an individual, those are your own name and address. Only the organization&rsquo;s
          administrators can read its billing details and download its invoices.
        </p>
        <p>
          The billing details and the invoices are held by our invoice service, which we run
          ourselves in a separate database at Supabase; AskOne&rsquo;s own database stores none of
          them. To issue an invoice, the invoice service reads the payment from Stripe, matched to
          the organization by its Clerk identifier, and issues the invoice in{" "}
          <strong>Fakturownia</strong>, our invoicing software. The VAT ID of a buyer in Poland is checked
          in the Ministry of Finance&rsquo;s <strong>VAT White List</strong> and any other EU VAT ID in the
          European Commission&rsquo;s <strong>VIES</strong> system, and invoices to companies are
          issued through <strong>KSeF</strong>, the Polish National e-Invoicing System, also run by
          the Ministry of Finance, as Polish law requires.
        </p>
        <p>
          <strong>Legal basis:</strong> compliance with a legal obligation (Art. 6(1)(c) GDPR) for
          issuing invoices, sending them to KSeF and keeping them for the period tax law sets; our
          legitimate interest (Art. 6(1)(f) GDPR) in checking VAT IDs, keeping the billing details
          ready for the next invoice, and keeping invoices after that period as our business
          records and to establish, exercise or defend legal claims. None of this relies on your
          consent.
        </p>

        <h2>If you start a room inside Zoom without an account</h2>
        <p>
          Zoom supplies an authenticated, encrypted app context. We use its user identifier to
          compute a <strong>keyed hash</strong>, so you can return to your rooms from a later
          meeting. We store that hash as the owner of an anonymous workspace, not the Zoom
          identifier itself. We request no email address, profile or meeting content, store no
          meeting identifier, and receive no Zoom access token.
        </p>
        <p>
          To limit automated room creation, we also store <strong>daily keyed hashes</strong> of
          the start request&rsquo;s IP address and host hash, with the date and a random request
          identifier. We never store the raw address in this ledger. These hashes change each
          UTC day; previous-day rows are removed by the next cleanup or room start. They are not
          attached to participant questions or votes.
        </p>
        <p>
          These rooms always use AI moderation, with the same question and display-name screening
          described above. If classification cannot run, questions wait for the host to approve
          or hide them. Keeping rooms requires an AskOne account and your confirmation; we do
          not connect an anonymous Zoom workspace to your account just because you sign in.
        </p>
        <p>
          <strong>Legal basis:</strong> performance of a contract (Art. 6(1)(b) GDPR) for running
          the rooms you request, and our legitimate interest (Art. 6(1)(f) GDPR) in preventing
          abusive room creation for the daily counters. The Start screen links these terms and
          this policy before you create a room.
        </p>

        <h2>If you start a room from ChatGPT without an account</h2>
        <p>
          When you use the AskOne plugin, ChatGPT sends us an <strong>anonymized user
          identifier</strong> that OpenAI creates for AskOne; it is not your name, email address or
          OpenAI account. We use it to compute a <strong>keyed hash</strong>, so you can return to
          your rooms in a later conversation, and store that hash as the owner of an anonymous
          workspace, not the identifier itself. We do not receive your conversation. What the
          plugin needs from you is a room name, or a poll&rsquo;s question and choices, when you ask
          for one. Each request also carries technical metadata from ChatGPT, such as request and
          session identifiers and your approximate location (your country, and sometimes your time
          zone). We keep none of it; the only use is that, when a time zone is sent, a room you do
          not name is named after its local start time.
        </p>
        <p>
          We check that every request that uses the plugin (creating a room or a poll, reading
          results, closing a room or getting a host link) comes from OpenAI&rsquo;s published
          server addresses. Only connecting to the plugin and reading its name, its instructions
          to ChatGPT and its list of tools, which hold nobody&rsquo;s data, work from anywhere.
          Those are OpenAI&rsquo;s servers, not your device, and we do not store them. The daily
          counters that limit automated room creation use daily keyed hashes of your ChatGPT
          identifier, not an IP address, and are removed as described above for Zoom.
        </p>
        <p data-returned-to="openai">
          <strong>What reaches OpenAI.</strong> The plugin returns to ChatGPT only what answers your
          request. Creating a room or a poll returns the room&rsquo;s name and join code, a link to
          the room, a link to its projector and a one-time link to your host controls, and a
          poll&rsquo;s question. If you already have an open room, it returns that room&rsquo;s name,
          join code and number of questions, and how many new rooms you can still start today.
          Closing a room returns its name and join code. When you ask for results, it returns your
          latest room&rsquo;s name, join code and whether it is open; each survey&rsquo;s question,
          type, status and number of respondents, with each choice and how many picked it, a
          rating&rsquo;s average and how many gave each score, and up to 30 of a word cloud&rsquo;s
          words with how many gave each;
          and up to 40 of its answered and approved questions, with their text, vote counts,
          whether each is answered and any comment the host wrote on it. A refusal returns only its
          reason and, when you have to wait, for how long. Once returned, that content is handled by
          OpenAI under its own terms and privacy policy, as part of the conversation you are having
          with it. Nothing else is returned: not your ChatGPT identifier, not participants&rsquo;
          display names, hashes or identifiers, not waiting or hidden questions, and no internal
          IDs or timestamps.
        </p>
        <p>
          These rooms work like rooms started in Zoom: always AI moderation, the same screening,
          the same lifetime and deletion, and the same choice to keep them in an account, which you
          make from the host controls. <strong>Legal basis:</strong> performance of a contract (Art.
          6(1)(b) GDPR) for running the rooms you request, and our legitimate interest (Art. 6(1)(f)
          GDPR) in preventing abusive room creation for the daily counters.
        </p>

        <h2>If you use AskOne in Google Meet</h2>
        <p>
          The AskOne add-on for Google Meet runs in the meeting&rsquo;s side panel and main stage.
          People who ask and vote there are participants as described above, recognised by the
          meeting-app cookie below, and never sign in.
        </p>
        <p>
          <strong>Hosts who start a Q&amp;A in Meet sign in with Google</strong>, because Meet does not
          tell an add-on who is using it. Until you have signed in, the add-on loads Google&rsquo;s
          sign-in script and Sign in with Google button from Google, and Google may offer to sign you
          in with an account already signed in to your browser (Google&rsquo;s One Tap prompt). The
          prompt and the button are Google&rsquo;s own content, served by Google under{" "}
          <a href="https://policies.google.com/privacy" target="_blank" rel="noopener noreferrer">Google&rsquo;s Privacy Policy</a>,
          and may use Google&rsquo;s own cookies; we do not see what happens inside them.
        </p>
        <p>
          When you sign in, Google gives the add-on a token signed by Google that contains your
          account&rsquo;s identifier and, as every Google sign-in does, your email address and basic
          profile (name and picture). We use only the identifier: we check Google&rsquo;s signature on
          the token, compute a <strong>keyed hash</strong> of the identifier and store that as the
          owner of an anonymous workspace, so you find your rooms in a later meeting. We discard your
          email address, name and picture as soon as the token is checked and never store them.
          In Meet, Google gives us no access or refresh token, we call no Google API on your behalf, and we do
          not read your meetings, calendar or contacts. So that each sign-in works only once, we keep a
          hash of its one-time random code, which says nothing about you, until the sign-in could no
          longer be used anyway: at most {MEET_NONCE_MAX_AGE / 60} minutes, plus our 15-minute cleanup.
        </p>
        <p>
          These rooms work like rooms started in Zoom: always AI moderation, the same screening, the
          same daily limits, the same lifetime and deletion, and the same choice to keep them in an
          account. <strong>Legal basis:</strong> performance of a contract (Art. 6(1)(b) GDPR) for
          signing you in and running the rooms you request.
        </p>
        <h2>If you use AskOne in Google Slides</h2>
        <p>
          Google sends the add-on signed identity tokens each time you open its sidebar or use a
          control. We verify that the request comes from our Google deployment and that the user
          token is valid for this add-on. As with Meet, we use only your Google account&rsquo;s
          identifier to compute a <strong>keyed hash</strong>; your email address, name and picture
          are not kept. Using the same Google account in Meet and Slides reaches the same anonymous
          workspace, rooms and daily limits. No AskOne account is needed.
        </p>
        <p>
          Starting or closing a room needs no access to a presentation. When you ask to insert or
          update a join slide, we request Google&rsquo;s <code>drive.file</code> permission for the
          active presentation. Google supplies its identifier and a temporary OAuth access token.
          We use them during that request to read the presentation structure, locate AskOne&rsquo;s
          objects and insert or update the public room link, code and QR image. A new start updates
          existing AskOne join slides in that presentation when this permission is already granted.
          Other slide content is left alone.
        </p>
        <p>
          Google may also send the presentation&rsquo;s title; we discard it. We do not store
          presentation identifiers, titles, deck contents, identity tokens or access tokens, and
          receive no refresh token. We do not search your Drive or open other presentations. No
          presentation data is sent to our AI moderation provider. The join slide contains public
          participation details, never an admin or Keep link. Those links are issued only when you
          request them and grant the separate authority described above.
        </p>
        <p>
          Rooms have the same AI moderation, Free limits, automatic closure, deletion and optional
          Keep flow as rooms started in Meet. Removing AskOne from Google removes the shared Meet
          and Slides add-on; it does not delete your AskOne rooms or remove slides already inserted
          in a presentation. You can remove those slides in Google Slides.
          <strong> Legal basis:</strong> performance of a contract (Art. 6(1)(b) GDPR) for the room and
          presentation changes you request.
        </p>
        <p>
          AskOne&rsquo;s use and transfer of information received from Google APIs to any other app
          will adhere to the{" "}
          <a href="https://developers.google.com/terms/api-services-user-data-policy" target="_blank" rel="noopener noreferrer">
            Google API Services User Data Policy
          </a>
          , including the Limited Use requirements. Google presentation data is used only to provide
          these features, never for advertising or to train a general-purpose AI model.
        </p>

        <h2>Cookies</h2>
        <p>
          <strong>AskOne uses essential cookies only.</strong> There is no cookie banner because
          there is nothing to consent to: we set no advertising, profiling or cross-site tracking
          cookies at all.
        </p>
        <ul>
          <li>
            <strong>
              <code>{VISITOR_COOKIE}</code>
            </strong>{" "}
            — the participant cookie described above. It holds a signed random value and nothing
            else. HttpOnly, SameSite=Lax, {COOKIE_DAYS} days. Strictly necessary: without it an open
            room cannot tell participants apart, so it cannot count a vote once or enforce a ban.
            This is why an open room asks you to turn cookies on.
          </li>
          <li>
            <strong><code>askone_embed_visitor</code></strong> serves the same purpose inside
            a meeting app. It is HttpOnly, Secure, SameSite=None and Partitioned, lasts
            {" "}{COOKIE_DAYS} days, and is restricted to our embedded pages. Its storage is
            separate for each top-level site: joining on your phone and inside a meeting
            makes you two participants. It is not a cross-site tracking identifier.
          </li>
          <li>
            <strong><code>{ZOOM_HOST_COOKIE}</code></strong> lets the Zoom panel recognise the
            host of an anonymous workspace. It contains a signed keyed hash, lasts{" "}
            {ZOOM_HOST_COOKIE_MAX_AGE / 3600} hours, and is HttpOnly, Secure, SameSite=None and
            Partitioned, restricted to <code>/embed/zoom</code>. It grants no access to member
            pages and is separate from the participant cookie.
          </li>
          <li>
            <strong><code>askone_zoom_keep</code></strong> temporarily carries a one-use keep
            ticket while you sign in and confirm a move. It lasts{" "}
            {ZOOM_KEEP_TICKET_MAX_AGE / 3600} hour, is HttpOnly and SameSite=Lax, and is restricted
            to <code>/keep</code>; it is Secure on HTTPS. Only the ticket&rsquo;s hash is stored
            in the database. A replacement ticket invalidates the previous one, and a successful
            move consumes it.
          </li>
          <li>
            <strong><code>{ZOOM_HANDOFF_COOKIE}</code></strong> briefly carries the one-use code from
              a host-controls link from Zoom, Google Meet, Google Slides or ChatGPT, until you select Open host controls. It
            lasts {ZOOM_HANDOFF_MAX_AGE / 60} minutes, is HttpOnly and SameSite=Lax, and is
            restricted to <code>/h</code>; it is Secure on HTTPS. Only the code&rsquo;s hash is
            stored in the database, and using it, replacing it or the 10 minutes running out
            deletes it. Using it sets the Zoom host cookie above in that browser.
          </li>
          <li>
            <strong><code>{MEET_HOST_COOKIE}</code></strong> lets the Google Meet add-on recognise the
            host who signed in with Google. It holds only the keyed hash described above, signed,
            lasts {MEET_HOST_COOKIE_MAX_AGE / 86400} days and is renewed for another{" "}
            {MEET_HOST_COOKIE_MAX_AGE / 86400} days whenever you open the add-on. It is HttpOnly,
            Secure, SameSite=None and Partitioned, restricted to <code>/embed/meet</code>, and grants
            no access to member accounts.
          </li>
          <li>
            <strong><code>{MEET_NONCE_COOKIE}</code></strong> ties a Google sign-in in the Meet add-on
            to the browser that started it: it holds a signed one-time random code, which Google also
            puts into the sign-in token. It lasts {MEET_NONCE_MAX_AGE / 60} minutes, is HttpOnly,
            Secure, SameSite=None and Partitioned, is restricted to <code>/embed/meet/sign-in</code>,
            and is cleared when a sign-in is checked.
          </li>
          <li>
            <strong><code>askone-theme</code></strong> remembers Light or Dark for up to one
            year when you choose a theme different from your device’s current setting.
            Choosing the matching theme removes the cookie and follows your device again.
            It holds no identifier and is a first-party functional preference cookie.
            It needs no consent banner.
            Inside a meeting, <code>askone-embed-theme</code> stores the same choice with
            Secure, SameSite=None and Partitioned attributes, restricted to embedded pages.
          </li>
          <li>
            <strong>Clerk session cookies</strong> — set only while you are signed in, to keep you
            signed in. Strictly necessary.
          </li>
        </ul>

        <h2>Analytics</h2>
        <p>
          We use <strong>Microsoft Clarity</strong> to see how the screens are used — where people
          hesitate, what they never find. It is configured to run{" "}
          <strong>without cookies</strong>: the Clarity project has cookie storage switched off and
          the page tells Clarity that both analytics and advertising storage are{" "}
          <strong>denied</strong> before it collects anything. In that mode Clarity assigns an
          identifier per page view and cannot follow you between visits or across sites.
        </p>
        <p>
          Clarity records how pages are used, not what you typed: text you enter is masked before it
          leaves your browser. If Clarity is not configured on the deployment you are using, no
          analytics script loads at all.
          Clarity does not load inside our embedded meeting pages.
        </p>
        <p>
          <strong>Legal basis:</strong> legitimate interest (Art. 6(1)(f) GDPR) in understanding and
          improving the product, weighed against a cookieless configuration that does not track
          individuals.
        </p>
        <p data-usage-log="api-mcp">
          <strong>API and MCP usage log.</strong> When an AI assistant, a script or the AskOne
          plugin in ChatGPT calls our API or MCP server, we record one line per request, so we can
          see which tools are used and how often: the time, the endpoint and the method or tool
          called, whether it succeeded or why it was refused, how long it took, which software
          called (the client ID it signed in with, which is often a web address, or else the
          name and version it reports, or else its user-agent string, up to 200 characters), and
          the workspace it concerned. To tell callers
          apart we record an API token&rsquo;s internal ID and its organization&rsquo;s Clerk ID; for
          a signed-in call, your <strong>Clerk user and organization IDs</strong> (the identifiers
          our database already holds for members, never your email or name) and a keyed hash of
          the user ID; and for ChatGPT, a <strong>keyed hash</strong> of ChatGPT&rsquo;s anonymized
          identifier, separate from the one that owns your rooms. We record no tool arguments, room
          content, questions, IP addresses or tokens. A line is deleted once it is{" "}
          <strong>{MCP_CALL_RETENTION_MONTHS} months old</strong>, by the cleanup that runs every 15
          minutes. The identifiers in it are the same each time you call, so your calls can be
          counted together over that period. <strong>Legal basis:</strong> legitimate interest
          (Art. 6(1)(f) GDPR) in understanding how the API and its integrations are used and
          keeping them working.
        </p>

        <h2>Who else processes it</h2>
        <ul>
          <li>
            <strong>Clerk</strong> — accounts, organizations, sign-in, and subscription billing.
          </li>
          <li>
            <strong>Supabase</strong> — the database holding rooms, questions, votes, survey answers,
            participant hashes and the API usage log, and, in a separate project, billing details
            and invoices.
          </li>
          <li>
            <strong>Our hosting provider</strong> — serves the application.
          </li>
          <li>
            <strong>Microsoft Clarity</strong> — cookieless product analytics, as described above.
          </li>
          <li>
            <strong>OpenRouter and TypeSafe</strong> — classify question text in rooms whose
            administrator selected AI moderation and in anonymous Zoom, Google Meet, Google Slides and ChatGPT rooms, and screen display names in every room, as
            described above.
          </li>
          <li>
            <strong>Stripe</strong>, through Clerk, if you buy a paid plan. We never see or store
            your card details.
          </li>
          <li>
            <strong>Fakturownia</strong> — issues and stores invoices, if your organization pays
            for a plan.
          </li>
        </ul>
        <p>
          Each is a processor acting on our instructions under a data processing agreement. Where
          any of them processes data outside the European Economic Area, that transfer relies on the
          European Commission&rsquo;s Standard Contractual Clauses.
        </p>
        <p>
          VIES (the European Commission with the EU member states&rsquo; tax administrations) and
          the Polish Ministry of Finance (the VAT White List and KSeF) are not our processors: they
          receive a VAT ID or an invoice because the law requires or provides for it.
        </p>

        <h2>How long we keep it</h2>
        <ul>
          <li>
            <strong>Organization room data, including rooms kept from Zoom, Google Meet, Google Slides or ChatGPT</strong> — questions, votes, survey answers, participant hashes and
            display names — is kept while the room is open and for{" "}
            <strong>30 days after it is closed</strong>.
          </li>
          <li>
            <strong>Administrator and moderator accounts</strong> are kept until you ask us to delete
            the account.
          </li>
          <li>
            <strong>Ban and display-name block records</strong> are kept for as long as the
            workspace exists. Each stops applying after 24 hours; retained expired rows are
            ignored.
          </li>
          <li>
            <strong>API and MCP usage log</strong> lines are kept for {MCP_CALL_RETENTION_MONTHS}{" "}
            months, whether or not the workspace they name still exists.
          </li>
          <li>
            <strong>Invoices</strong>, including the buyer details printed on them, are kept for
            at least five years from the end of the year in which the tax was due, as Polish tax
            law requires (VAT Act art. 112; Tax Ordinance art. 70 § 1), and after that for as
            long as we need them as business records or to establish, exercise or defend legal
            claims.
          </li>
          <li>
            <strong>Saved billing details</strong> are kept so that the organization&rsquo;s next
            invoice uses them. An administrator can change them at any time, and we delete them on
            request; invoices already issued keep the buyer details printed on them.
          </li>
        </ul>
        <ZoomRetention />
        <ProseBox>
          <p>
            <strong>Being straight with you about deletion:</strong> the 30-day date is recorded
            against every closed organization room, and deleting a workspace deletes everything
            under it immediately. The <em>scheduled</em> job that sweeps expired organization rooms
            is not running yet. This gap does not apply to the cleanup of anonymous Zoom, Google Meet, Google Slides and
            ChatGPT rooms described above. In the meantime we delete on request, promptly, and you should ask — see below.
          </p>
        </ProseBox>

        <h2>Your rights</h2>
        <p>Under the GDPR you may ask us to:</p>
        <ul>
          <li>tell you what we hold about you, and give you a copy (Art. 15);</li>
          <li>correct anything inaccurate (Art. 16);</li>
          <li>delete it (Art. 17);</li>
          <li>restrict what we do with it (Art. 18);</li>
          <li>hand it over in a portable form (Art. 20);</li>
          <li>
            object to processing based on legitimate interest, including the analytics above (Art.
            21).
          </li>
        </ul>
        <p>
          We cannot delete an issued invoice on request while the law requires us to keep it or
          while we need it to establish, exercise or defend a legal claim (Art. 17(3)(b) and (e)
          GDPR).
        </p>
        <p>
          There is no charge, and we answer within one month. Write to us at the address above
          {CONTACT_EMAIL ? (
            <>
              {" "}
              or at <a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a>
            </>
          ) : null}
          .
        </p>
        <ProseBox>
          <p>
            <strong>A limit worth knowing about, if you are a participant.</strong> We identify you
            only by a hash of a cookie we cannot read back. If you still have the cookie, tell us
            which room and when, and we can find your rows. If you have cleared it, we genuinely
            cannot — there is nothing linking those rows to you, which is the same property that
            protects you the rest of the time.
          </p>
        </ProseBox>
        <p>
          You also have the right to complain to a supervisory authority. Ours is the{" "}
          <strong>{DPA.name}</strong>, {DPA.address} —{" "}
          <a href={DPA.url} rel="noreferrer">
            {DPA.url}
          </a>
          .
        </p>

        <h2>Security</h2>
        <p>
          Only our server talks to the database; no key that could read it is ever sent to a
          browser. Row-level security is switched on for every table with no policies at all, so a
          leaked public key reads nothing. Participant cookies are signed, and only their hashes are
          stored. Every change to a room is checked against the workspace that owns it, on the
          server, on every request.
        </p>

        <h2>Children</h2>
        <p>
          AskOne is not directed at children under 16. Participants are never asked for personal
          details, so a child joining a room shares no more than an adult does: a question, a vote,
          a survey answer, and a name only if they type one.
        </p>

        <h2>Changes</h2>
        <p>
          If this policy changes we update the date at the top. Material changes affecting
          administrators and moderators are notified by email through Clerk.
        </p>

      </Prose>
    </>
  );
}
