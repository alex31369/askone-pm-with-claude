import type { Metadata } from "next";
import Link from "next/link";
import { DocsGuide } from "@/components/DocsGuide";
import { ProseBox } from "@/components/kit";
import { ZoomRetention } from "@/components/ZoomRetention";
import { docsEntry } from "@/lib/docs";
import { SLIDES_COPY as copy } from "@/lib/google-slides-copy";
import { MARKETPLACE_LISTINGS } from "@/lib/marketplace";
import { ZOOM_HANDOFF_MAX_AGE } from "@/lib/zoom-policy";

const GUIDE = docsEntry("/docs/slides");

export const metadata: Metadata = {
  title: GUIDE.title,
  alternates: { canonical: GUIDE.href },
  description: GUIDE.summary,
};

export default function SlidesDocsPage() {
  return (
    <DocsGuide entry={GUIDE} updated="6 November 2026">
      <p>
        Using AskOne during a call? See <Link href="/docs/meet">AskOne for Google Meet</Link> or{" "}
        <Link href="/docs/zoom">AskOne for Zoom</Link>.
      </p>
      <p>
        Start live audience Q&amp;A from Google Slides and add a join slide with a link, room code
        and QR code. Your audience asks and upvotes from their phones, without an account or an app.
        The join slide stays in your presentation so you can show it wherever you need it.
      </p>

      <h2>Before you start</h2>
      <ul>
        <li>Use Google Slides on the web and a presentation you can edit.</li>
        <li>
          No AskOne account is needed. Google identifies you to the add-on so that you can return
          to your rooms. Use the same Google account in AskOne for Meet and Slides to find the same
          rooms; they share one open-room limit.
        </li>
        <li>Your work or school administrator may need to allow AskOne.</li>
      </ul>

      <h2>Adding the add-on</h2>
      <ol>
        <li>
          Open <a href={MARKETPLACE_LISTINGS.meet.url}>AskOne on Google Workspace Marketplace</a>,
          signed in to your Google account, and select Install. Meet and Slides use the same AskOne
          installation.
        </li>
        <li>
          Review Google&rsquo;s permission prompt. AskOne uses your Google account&rsquo;s
          identifier to recognise your rooms. Access to the active presentation is requested when
          you insert or update a join slide; you can start Q&amp;A without that access.
        </li>
        <li>
          Open a presentation and select AskOne in Google Slides&rsquo; side panel. Until a room is
          open, the panel is headed <strong>{copy.title}</strong>.
        </li>
      </ol>

      <h2>Start Q&amp;A</h2>
      <ol>
        <li>
          Read the consent line, then select <strong>{copy.start}</strong>. The room opens with a
          six-character code, AI moderation and space for up to 100 participants.
        </li>
        <li>
          While a room is open, the sidebar shows its audience link instead. To replace it, open
          the More section and select <strong>{copy.startNew}</strong>; the sidebar names the open room
          and shows its question count. <strong> {copy.keepOpen}</strong> is the first choice and changes nothing.
          <strong> {copy.replace}</strong> confirms the replacement. This also applies to a room you
          started with the same account in Meet.
        </li>
        <li>
          Share the room&rsquo;s join link or insert a join slide. People scan the QR code or open
          the link, ask questions and upvote the questions they want answered.
        </li>
      </ol>

      <h2>Insert or update a join slide</h2>
      <ol>
        <li>
          Choose <strong>{copy.insert}</strong> or <strong>{copy.update}</strong>. On the first use in a presentation,
          Google asks you to allow access to that file. Grant it to continue, or cancel and keep
          sharing the join link instead. After granting access, select the action again.
        </li>
        <li>
          Insert adds a join slide and updates any existing AskOne join slides. Update refreshes
          their room link, code and QR image without adding another slide. You can move these slides
          to the start, the end or anywhere else in your presentation.
        </li>
        <li>
          Each time you start a new Q&amp;A, AskOne updates all its existing join slides in the
          active presentation if you have already granted access. Without that grant, the room
          still starts and the sidebar explains how to update the slides. Select <strong>{copy.update}</strong>,
          grant access and retry before presenting.
        </li>
      </ol>
      <ProseBox>
        <p>
          A join slide is a fixed invitation, not a live feed of questions. AskOne changes only its
          own join-slide objects. Your other text, images and slides remain as you made them. A
          copied presentation can keep its old invitation, so check the room code before
          presenting. Slides you duplicate yourself may no longer be recognised by AskOne; if
          updating leaves an old invitation, remove it and use <strong>{copy.insert}</strong>.
        </p>
      </ProseBox>

      <h2>Present and manage the room</h2>
      <p>
        Show the join slide during your presentation. To show the live questions instead, select
        <strong>{copy.wall}</strong> to open the projector view in a browser tab. It needs no sign-in and carries no host
        controls. The audience keeps asking and voting while you present.
      </p>
      <p>
        Google Slides does not keep the add-on sidebar available during slideshow presentation.
        Before presenting, select <strong>{copy.admin}</strong> to open the host controls in a browser tab,
        which you can move to another screen. On your own device, confirm with <strong>{copy.adminLink}</strong>. It
        works once, within {ZOOM_HANDOFF_MAX_AGE / 60} minutes; anyone holding it can run your room,
        so never put it in the deck or audience chat. Requesting another link cancels the old one.
      </p>
      <p>
        The browser host panel lets you approve or hide waiting questions and run surveys. Its
        labels mention Zoom because the same panel serves rooms started in Zoom, Meet and Slides.
        To close the room from Slides, choose <strong>{copy.close}</strong> and confirm; keeping it
        open is the default.
      </p>

      <h2>Keep your rooms</h2>
      <p>
        In the sidebar&rsquo;s More section, select <strong>{copy.keep}</strong> to open a Keep link in your browser. Create an AskOne
        account or sign in, and choose an organization where you can manage rooms.
        Review and confirm the move. The link works once within an hour and covers all surviving
        rooms in the shared Meet and Slides workspace, including closed rooms. Join codes stay
        the same. Afterwards, manage those rooms in your organization&rsquo;s console.
      </p>

      <h2>What AskOne accesses</h2>
      <p>
        AskOne verifies Google&rsquo;s signed identity tokens and keeps a keyed hash of your Google
        account identifier. It does not keep your email, name or picture. When you allow an insert
        or update, Google gives AskOne the active presentation&rsquo;s identifier and a temporary
        access token. AskOne uses them only for that request and stores neither; a title Google
        sends is discarded. It reads the presentation structure to find AskOne objects, changes
        only those objects and does not search your Drive. Presentation data is never sent to AI
        moderation. See the <Link href="/privacy">Privacy Policy</Link> for the full account.
      </p>

      <h2>Removing the add-on and deleting data</h2>
      <ol>
        <li>
          Open <a href="https://workspace.google.com/marketplace/myapps">your Google Marketplace apps</a>,
          find AskOne, select Uninstall and confirm. This removes the shared Meet and Slides
          add-on. If your administrator installed it, ask them to remove it.
        </li>
        <li>
          Join slides already inserted remain part of your presentation. Delete them in Google
          Slides if you no longer want them.
        </li>
        <li>
          Uninstalling does not delete AskOne rooms. Rooms kept in an organization remain there;
          temporary rooms follow the automatic retention below.
        </li>
      </ol>
      <p>
        The following anonymous-room retention also applies to every room started in Google Slides,
        including if you remove the add-on or never open the presentation again.
      </p>
      <ZoomRetention />
      <p>
        Organization retention and requests to delete your data are described in the{" "}
        <Link href="/privacy">Privacy Policy</Link>. Contact details are on{" "}
        <Link href="/support">Support</Link>.
      </p>

      <h2>If something is not working</h2>
      <ul>
        <li>
          If access to the presentation is refused or revoked, the room still works. Request
          the insert or update again and allow access to the active file.
        </li>
        <li>
          If the room started but the slide update failed, return to the existing room and retry
          the update. Starting another room would replace the invitation again.
        </li>
        <li>
          If a join slide shows an old code, update it from AskOne in that presentation before
          your audience scans it. Other presentations are never updated in the background.
        </li>
      </ul>
    </DocsGuide>
  );
}
