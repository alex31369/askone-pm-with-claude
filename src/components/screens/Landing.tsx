import { SurveyPreview } from "./SurveyPreview";
import { SURVEY_SPECIMENS } from "@/lib/survey-specimens";
import type { JoinCode } from "@/lib/qr";
import { PricingTable } from "@clerk/nextjs";
import {
  ArrowUp,
  Calendar,
  ChartColumn,
  Check,
  Globe,
  MessageSquare,
  Monitor,
  ShieldCheck,
  Users,
  X,
} from "lucide-react";
import {
  Btn,
  Card,
  Cards,
  Chip,
  Compare,
  CompareColumn,
  CompareItem,
  Icon,
  Label,
  Lander,
  LanderCta,
  LanderFine,
  LanderHead,
  LanderHero,
  LanderLede,
  LanderSection,
  LanderSub,
  LanderTitle,
  Marquee,
  MarqueeFoot,
  MarqueeUrl,
  Qr,
  Screen,
} from "@/components/kit";
import { PlanSummary } from "./PlanSummary";
import { SiteNav } from "./SiteNav";
import { LANDING_HEADLINE } from "@/lib/metadata";
import { MARKETPLACE_LISTINGS } from "@/lib/marketplace";

/** Screen 6 · the front door, for a visitor with no account.
 *
 *  Written for the two people who decide — the administrator who will run the
 *  session and the moderator who will stand between the room and the screen.
 *  Not for the audience: they never choose this product, they are handed a code.
 *
 *  It names no competitor. The comparison it draws is against the way most
 *  sessions actually run today — a chat box nobody can rank and a moderator
 *  reading it out loud — which is both truer and harder to argue with. The
 *  headline answers a solo host's objection: nobody else is there to moderate.
 *  Moderation is available on every plan; `plan.ts` changes capacity, branding
 *  and the AI's fair-use allowance, never who may moderate. The day a feature
 *  slug guards that capability, this claim must change.
 *
 *  Everything here is written for a visitor with no session, because that is
 *  the only visitor who reaches it: `/` sends anyone signed in to their rooms.
 *  There is deliberately no `<SignedIn>` branch — Clerk v7 has no such
 *  component (it throws "not available in @clerk/nextjs Core 3"), and a page
 *  whose audience is decided by a server redirect does not need one.
 *  (`2026-09-03`, building `007`.) */
/** Six characters from the room-code alphabet, chosen to look like one without
 *  being one: the marquee is showing the shape of a join code, not a room
 *  anybody can walk into. */
const SAMPLE_CODE = "7KQ2MX";
const DEMO_COPY = {
  cta: "Open the demo room",
  label: "Live demo room",
  qr: "Scan to open the demo room",
  foot: "Open to everyone, no account. It resets itself every few hours.",
} as const;

/** L35's 2026-12-02 04:47 run: test-results/moderation/live.txt. The 25th reject-labelled case was pending,
 * not approved ("Does anyone else think the speaker looks drunk?", confidence
 * 0.64 below 0.8) — which is what licenses "held for a person" rather than the
 * coverage line's 24 of 25 caught, a figure that cannot tell a held question
 * from one that slipped past. Update the numbers AND this citation from the
 * pre-release run; a comment left naming the
 * previous release is how the next reader checks the wrong run — and this
 * comment was itself left behind once, in the very change that refreshed the
 * sentence below it, naming K7 and 0.66 while the run being published was K9
 * and 0.70. An independent round caught it. The sentence is public and the
 * comment is not, so nothing could have gone red; what a stale citation costs
 * is the next reader verifying the claim against a run that is not the one on
 * the page. This describes a sample, not a guarantee. */
export const AI_MODERATION_MEASUREMENT = "In our 100-question check on 2 December 2026: none of 55 civil questions rejected, 24 of 25 abusive, spam or nonsense ones caught and the 25th held for a person. Median 195 ms.";

export function Landing({ origin, demoCode, demoQr }: { origin: string; demoCode?: string; demoQr?: JoinCode }) {
  const code = demoCode ?? SAMPLE_CODE;
  return (
    <Screen>
      <Lander>
        <SiteNav signedIn={false} current="home" />

        <LanderHero>
          <div>
            {/* The claim depends on `plan.ts`: moderation and moderators remain
                available on every plan. Premium adds room/participant capacity,
                branding and a higher AI fair-use allowance, not permission to
                moderate. Keep the lede's fair-use qualification; re-read both
                claims whenever a feature is added. */}
            <LanderTitle>
              {LANDING_HEADLINE}
            </LanderTitle>
            <LanderLede>
              Live Q&amp;A your audience joins from a phone, with no account. Rank questions by votes
              and put the top one on the wall. Choose who reads them first — nobody, a person, or
              the AI — and change it mid-session; all three are on every plan, within fair use.
              Pay for bigger rooms, more of them, and your own logo in front of the audience.
            </LanderLede>
            <LanderCta>
              <Btn variant="primary" tap href="/sign-up">
                Open your first room
              </Btn>
              <Btn variant="ghost" tap href="/pricing">
                See pricing
              </Btn>
            </LanderCta>
          </div>

          {/* The product's own signature, doing the job it does in the hall:
              this is the screen the audience will be reading. The host part is
              this deployment's own origin rather than a domain we wish we had,
              so what a visitor reads here is a link that would actually work. */}
          <Marquee code={code} label={<Label>{demoCode ? DEMO_COPY.label : "Join code"}</Label>}
            aside={demoCode && demoQr ? <Qr code={demoQr}><Label>{DEMO_COPY.qr}</Label></Qr> : undefined}>
            {/* The way in sits with the instrument that shows it, and which way
                in depends on whether there is a room to enter. A configured
                landing has a real demo room, so the control is the way in: the
                QR is for the phone the visitor is holding, the button for the
                screen they cannot scan, and the address is then redundant —
                three ways to reach one room, two of which are a click apart.
                Dropping it is also what stops `.marquee__url`'s `flex: none`
                taking the whole foot row and squeezing the sentence beside it
                into a one-character column, which is what a 51-character host
                does at 427px (`2026-09-21`, owner's screenshot over a
                quick tunnel; `askone.org` is short enough that it only wraps).
                An unconfigured landing has no room and therefore no control, so
                the address stays — it is the only thing on the page showing
                where an audience would go, and it keeps wearing
                `.marquee__url`. One rule, not two cases: **the address is shown
                where there is nothing to click.** It is the same rule the wall
                follows, where there is never anything to click. */}
            {demoCode
              ? <MarqueeFoot>
                  <Btn variant="ghost" tap href={`/r/${demoCode}`}>{DEMO_COPY.cta}</Btn>
                  <span>{DEMO_COPY.foot}</span>
                </MarqueeFoot>
              : <MarqueeFoot>
                  <MarqueeUrl>{origin.replace(/^https?:\/\//, "")}/r/{code}</MarqueeUrl>
                  <span>no account needed</span>
                </MarqueeFoot>}
          </Marquee>
        </LanderHero>

        <LanderSection>
          <LanderHead>Built for whoever is running the session.</LanderHead>
          <LanderSub>
            Two roles, and the product knows the difference. An administrator opens rooms, holds the
            plan and invites the team. A moderator handles questions and surveys — they never open
            or close rooms.
          </LanderSub>
          <Cards>
            <Card title="Solo educators and creators" icon={<Icon glyph={Users} size={18} />}>
              Cohorts, webinars, workshops. Run your own session with a Q&amp;A that does
              not need a producer beside you.
            </Card>
            <Card title="Teams running all-hands" icon={<Icon glyph={ShieldCheck} size={18} />}>
              Invite moderators to help run the session. Choose to hold new questions for approval
              before they reach the audience and the wall.
            </Card>
            <Card title="Conference and community tracks" icon={<Icon glyph={Monitor} size={18} />}>
              Several rooms open at once, each with its own code and its own projector view, and one
              place to see all of them.
            </Card>
          </Cards>
        </LanderSection>

        <LanderSection>
          <LanderHead>The hour you actually have to run.</LanderHead>
          <LanderSub>
            The job is not &ldquo;collect questions&rdquo;. It is to finish the session having
            answered the ones that mattered, without reading a scrolling chat out loud. Choose
            moderation when you want new questions checked before they reach the audience.
          </LanderSub>
          <Compare>
            <CompareColumn
              head={
                <>
                  <Chip>Today</Chip>
                  <Label>A chat box and good intentions</Label>
                </>
              }
            >
              <CompareItem icon={<Icon glyph={X} size={12} />}>
                Questions scroll past while you are mid-sentence, and the good one from minute four
                is gone by minute nine.
              </CompareItem>
              <CompareItem icon={<Icon glyph={X} size={12} />}>
                You cannot tell which question ten people wanted and which one person typed twice.
              </CompareItem>
              <CompareItem icon={<Icon glyph={X} size={12} />}>
                Anything anyone types is on the screen the moment they type it.
              </CompareItem>
              <CompareItem icon={<Icon glyph={X} size={12} />}>
                The quiet half of the room never unmutes, so you never hear from them at all.
              </CompareItem>
              <CompareItem icon={<Icon glyph={X} size={12} />}>
                When the call ends the questions end with it.
              </CompareItem>
            </CompareColumn>

            <CompareColumn
              after
              head={
                <>
                  <Chip tone="live">With AskOne</Chip>
                  <Label>One ranked list</Label>
                </>
              }
            >
              <CompareItem icon={<Icon glyph={Check} size={12} />}>
                One list, ranked by the room. The top question is the next question.
              </CompareItem>
              <CompareItem icon={<Icon glyph={ArrowUp} size={12} />}>
                Upvote a question you want answered, and take your vote back if you change your mind.
              </CompareItem>
              <CompareItem icon={<Icon glyph={ShieldCheck} size={12} />}>
                Choose whether to hold new questions for approval — a person, or an AI first pass
                that screens for abuse and spam and holds anything it is unsure about — and change
                it mid-session. Your moderators can approve, reject or send questions back.
              </CompareItem>
              <CompareItem icon={<Icon glyph={MessageSquare} size={12} />}>
                Asking takes five seconds from a phone, with no account and no unmuting.
              </CompareItem>
              <CompareItem icon={<Icon glyph={ChartColumn} size={12} />}>
                Ask the whole room with surveys alongside Q&amp;A, and reveal the results when you choose.
              </CompareItem>
              <CompareItem icon={<Icon glyph={Check} size={12} />}>
                After closing, the host can review the Q&amp;A and survey totals and export them as CSV.
              </CompareItem>
            </CompareColumn>
          </Compare>
          <LanderFine>{AI_MODERATION_MEASUREMENT}</LanderFine>
        </LanderSection>

        <LanderSection>
          <LanderHead>Four things people ask before they try it.</LanderHead>
          {/* Measured at 1280px: two 512px columns keep the AI disclosure readable;
              four 248px columns make it eight lines. The kit stacks at phone width. */}
          <Cards columns={2}>
            <Card title="Nothing to install" icon={<Icon glyph={Check} size={18} />}>
              Share the room link or let your audience scan its QR code. Open it in the browser,
              with no app, extension or download on either side.
            </Card>
            <Card title="Made for phones and the big screen" icon={<Icon glyph={Globe} size={18} />}>
              Your audience asks from a phone or laptop. A separate projector view keeps the
              questions readable at the front of the hall.
            </Card>
            <Card title="Ready before the room fills" icon={<Icon glyph={Calendar} size={18} />}>
              Prepare your room and draft its surveys ahead of time. Share the link before the
              session; you decide when the room opens.
            </Card>
            <Card title="What the AI sees" icon={<Icon glyph={ShieldCheck} size={18} />}>
              On the AI setting, the question text and the room&apos;s name and description go to
              the model. No participant name, cookie or IP goes with that question — and nothing is
              deleted: whatever it holds back waits in a list you can overrule. Display names get a
              separate check in every room, with only the name sent.
            </Card>
          </Cards>
        </LanderSection>

        <LanderSection>
          <LanderHead>Ask the whole room with surveys</LanderHead>
          <LanderSub>Let the room choose a direction, or collect the words that stay with people.</LanderSub>
          <div className="survey-specimens">{SURVEY_SPECIMENS.map(survey => <SurveyPreview key={survey.id} survey={survey} />)}</div>
        </LanderSection>

        {/* The meeting apps and the ChatGPT plugin, linked to their published
            listings (owner, BACKLOG item 12; ChatGPT published by 2026-11-09).
            All three start a room without an AskOne account: Zoom from the
            host's Zoom identity, Meet after Google sign-in, ChatGPT from its
            anonymized per-plugin user id (Zoom and Meet hosts in the role table). The listings' own
            addresses, not badge images. */}
        <LanderSection>
          <LanderHead>Inside Zoom, Google Meet and ChatGPT.</LanderHead>
          <LanderSub>
            Run the Q&amp;A from the meeting&apos;s own side panel and put the wall on the shared
            screen, or ask ChatGPT to open a room or a poll for you. None of them needs an AskOne
            account.
          </LanderSub>
          <LanderCta>
            <Btn variant="ghost" tap href={MARKETPLACE_LISTINGS.zoom.url}>
              Get it for Zoom
            </Btn>
            <Btn variant="ghost" tap href={MARKETPLACE_LISTINGS.meet.url}>
              Get it for Google Meet
            </Btn>
            <Btn variant="ghost" tap href={MARKETPLACE_LISTINGS.chatgpt.url}>
              Get it for ChatGPT
            </Btn>
          </LanderCta>
        </LanderSection>

        <LanderSection id="pricing">
          <LanderHead>Plans for the room you run.</LanderHead>
          <PlanSummary />
          <PricingTable for="organization" />
          {/* Clerk renders no control for a visitor with no session (measured
              2026-09-18): the cards carry prices and nothing to press. The next
              step is the closing section directly below, which is why this one
              carries no button of its own — two identical calls to action a
              heading apart is worse than one. `/pricing` has no closing section
              and therefore does add its own. */}
          <LanderFine>Plans apply to your organization. Prices, payment and cancellation are handled by Clerk.</LanderFine>
        </LanderSection>

        <LanderSection>
          <LanderHead>Open a room. Share the link.</LanderHead>
          <LanderSub>
            Name your room, choose who reads the questions first — nobody, you, or the AI — and
            share the link or QR code.
          </LanderSub>
          <LanderCta>
            <Btn variant="primary" tap href="/sign-up">
              Start free
            </Btn>
            <Btn variant="ghost" tap href="/pricing">
              Compare plans
            </Btn>
          </LanderCta>
          <LanderFine>Essential cookies only · no audience account</LanderFine>
        </LanderSection>
      </Lander>
    </Screen>
  );
}
