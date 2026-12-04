import { SurveyPreview } from "./SurveyPreview";
import { audienceSurveys } from "@/lib/surveys";
import { CloseEmailStatus } from "./CloseEmailStatus";
import { AutoRefresh } from "./AutoRefresh";
import { FeedPages } from "./FeedPages";
import { questionFeedHref, type FeedOptions, type MemberFeedView } from "@/lib/feed";
import Link from "next/link";
import { UserButton } from "@clerk/nextjs";
import { ArrowUpRight, ShieldCheck, Trash } from "lucide-react";
import {
  Bar,
  Btn,
  Chip,
  Cluster,
  Icon,
  Label,
  Lamp,
  Marquee,
  MarqueeFoot,
  MarqueeUrl,
  Meter,
  OnAir,
  Page,
  PageBack,
  PageFoot,
  PageHead,
  Panel,
  PanelHead,
  PanelDisclosure,
  PanelNote,
  PanelPane,
  PanelSplit,
  PanelTitle,
  Screen,
  TabLink,
  TabsNavigation,
} from "@/components/kit";
import type { JoinCode } from "@/lib/qr";
import type { Question, Room, WorkspaceView } from "@/lib/rooms";
import { CopyLink } from "./CopyLink";
import { JoinQr } from "./JoinQr";
import { ModeratedQuestions } from "./ModeratedQuestions";
import { PreparedRoomEditor } from "./PreparedRoomEditor";
import { RoomNameEditor } from "./RoomNameEditor";
import { RoomModeration } from "./RoomModeration";
import { RoomDescription } from "./RoomDescription";
import { RoomActions } from "./RoomActions";
import { WorkspaceOrganizationSwitcher } from "./WorkspaceOrganizationSwitcher";
import { formatRoomStarts } from "@/lib/room-schedule";
import { instantToWallTime } from "@/lib/time";
import type { Survey } from "@/lib/surveys";
import { SurveysPanel } from "./SurveysPanel";
import { RoomReport } from "./RoomReport";
import { ConsoleSections, type ConsoleSection } from "./ConsoleSections";
import type { RoomReport as Report } from "@/lib/room-report";

/** One room for its members: prepare its details before opening, work its
 * queue while open, and retain the Q&A after closing. Prepared rooms have no
 * audience, meters or moderation queue. Each lifecycle has explicit controls. */
/** `16 min` reads as a figure with its unit in a small, as the approved
 * prototype drew it; `1 h 31 min` keeps the hours inline and the last unit
 * small. No label means an em dash, and no unit. */
function openForValue(openFor: string | null | undefined) {
  if (!openFor) return "—";
  const at = openFor.lastIndexOf(" ");
  return at < 0 ? openFor : <>{openFor.slice(0, at)}<small>{openFor.slice(at + 1)}</small></>;
}

export function HostRoom({
  room,
  questions,
  aiRejectedQuestions = [],
  aiRejectedCount = 0,
  aiModerationPaused = false,
  surveys,
  report,
  workspace,
  code, options, view = "moderate", nextCursor, emailSent, emailConfigured, canRetryEmail,
}: {
  room: Room;
  emailSent: boolean;
  canRetryEmail: boolean;
  emailConfigured: boolean;
  questions: Question[];
  aiRejectedQuestions?: Question[];
  aiRejectedCount?: number;
  aiModerationPaused?: boolean;
  surveys: Survey[];
  report: Report | null;
  options: FeedOptions;
  view?: MemberFeedView;
  nextCursor: string | null;
  /** Carries what this caller may do here — resolved from permissions, never
   *  from a role, so this screen and the server can never disagree about who
   *  may close a room. */
  workspace: WorkspaceView;
  code: JoinCode;
}) {
  const open = room.status === "open";
  const prepared = room.status === "prepared";
  const closed = room.status === "closed";
  const { canManage, canModerate, canBan } = workspace;
  const joinDetails = <Marquee code={room.code} className="panel__pane" label={<Label>Join code</Label>}>
    {/* Uniformity, not a repair — say so, or the next reader infers a bug here
        that never existed. This foot has one child and no sibling competing for
        width, so the landing's break cannot happen: measured 2026-09-20,
        `askone.org/r/XXXXXX` is 123px inside a 262px container even at 320px,
        identical pinned or bare. The primitive is applied anyway so an address
        in a marquee foot has one rendering, not two that can drift. */}
    <MarqueeFoot><MarqueeUrl><Link href={code.url}>{code.url.replace(/^https?:\/\//, "")}</Link></MarqueeUrl></MarqueeFoot>
    <JoinQr code={code} fileName={room.code} actions={
      <Btn variant="ghost" tap href={code.url} target="_blank" rel="noreferrer">Open as a participant <Icon glyph={ArrowUpRight} /></Btn>
    } />
  </Marquee>;

  // What a phone shows one segment at a time, in the order a wide screen stacks
  // them; a section this room does not have is not offered (owner,
  // `2026-11-07`, design review call 3).
  const surveysShown = workspace.canSurvey && !closed;
  const sections: ConsoleSection[] = [
    ...(closed && report ? [{ id: "report" as const, label: "Report" }] : []),
    ...(!prepared ? [{ id: "questions" as const, label: "Questions", waiting: room.waiting }] : []),
    ...(surveysShown ? [{ id: "surveys" as const, label: "Surveys" }] : []),
    { id: "settings" as const, label: "Settings" },
  ];

  const status = prepared ? <Panel>
    <PanelHead><Lamp /><Chip>Upcoming</Chip><PanelTitle>{formatRoomStarts(room.startsAt, room.startsTz) ?? "Ready when you are"}</PanelTitle></PanelHead>
    {joinDetails}
  </Panel> : <Panel>
    <PanelHead lit={open}>
      {open ? (
        <OnAir>Live</OnAir>
      ) : (
        <>
          <Lamp />
          <Chip>Closed{room.closedOn ? ` · ${room.closedOn}` : ""}</Chip>
        </>
      )}
      <PanelTitle>{open ? "Taking questions" : "Not taking questions"}</PanelTitle>
    </PanelHead>
    {open ? <PanelSplit live
      left={joinDetails}
      right={
        <PanelPane className="meters">
          <Meter
            label="Active now"
            value={room.here}
          />
          <Meter label="Questions" value={room.questionCount} />
          <Meter label="Open for" value={openForValue(room.openFor)} />
          <Meter
            label="Joined"
            value={<>{room.joinedTotal ?? 0}{room.cap !== null && <small>of {room.cap.toLocaleString("en-US")}</small>}</>}
            fill={room.cap === null ? undefined : (room.joinedTotal ?? 0) / room.cap}
          />
        </PanelPane>
      }
    /> : <PanelPane>
      <Cluster>
        <Btn variant="ghost" tap href={`/r/${room.code}`} target="_blank" rel="noopener noreferrer">Read the Q&A</Btn>
        <CopyLink url={code.url} />
      </Cluster>
      <PanelNote>The Q&A stays readable after the room closes. New questions, votes and survey answers are off.</PanelNote>
    </PanelPane>}
  </Panel>;

  return (
    <Screen>
      <AutoRefresh />
      <Bar
        live={open}
        plan={workspace.plan}
        account={
          <Cluster>
            <WorkspaceOrganizationSwitcher canManage={workspace.canManage} canTokens={workspace.canTokens} canBilling={workspace.canBilling} />
            <UserButton />
          </Cluster>
        }
      />
      <Page>
        <PageBack href="/rooms">All rooms</PageBack>
        <PageHead title={room.name}>
          <RoomActions room={room} canManage={canManage} presentation="console"
              revealing={surveys.some(survey => survey.kind !== "word_cloud" && survey.status === "live" && survey.resultsPublic)} />
        </PageHead>

        {/* The segments sit under the room's state: the live join panel stays
            on top of a phone's console, and a closed room's Report leads. */}
        <ConsoleSections sections={sections} before={closed
          ? canManage && <CloseEmailStatus code={room.code} sent={emailSent} configured={emailConfigured} canRetry={canRetryEmail} />
          : status}>

          {closed && report && <div data-section="report"><RoomReport report={report} code={room.code} canSurvey={workspace.canSurvey} /></div>}

          {closed && status}

          {!prepared && <div data-section="questions"><Panel>
            <PanelHead>
              <PanelTitle>Questions</PanelTitle>
              {(room.moderated || room.waiting > 0) && (
                <Chip tone={room.waiting > 0 ? "live" : undefined}>
                  <Icon glyph={ShieldCheck} size={10} />{" "}
                  {room.waiting > 0 ? `${room.waiting} waiting` : room.moderation === "ai" ? "AI first" : "Moderated"}
                </Chip>
              )}
              {canModerate && <Cluster push>
                <TabsNavigation label="Question view">
                  {(["moderate", "audience", "answered"] as const).map(mode => <TabLink key={mode} selected={view === mode}
                    href={questionFeedHref(`/rooms/${room.code}`, { ...options, cursor: mode === view ? options.cursor : null }, mode)}>
                    {mode === "moderate" ? "Moderate" : mode === "audience" ? "Audience view" : `Answered (${room.answered})`}
                  </TabLink>)}
                </TabsNavigation>
              </Cluster>}
            </PanelHead>
            {aiModerationPaused && <PanelPane><PanelNote>{canModerate
              ? "AI moderation is paused for today. New questions wait for you."
              : "AI moderation is paused for today. New questions wait for a moderator."}</PanelNote></PanelPane>}
            {/* Keyed by what the list is, so a new view, sort or page starts with
                every row known rather than holding them all as arrivals. */}
            <ModeratedQuestions key={`${view}:${options.sort}:${options.cursor ?? ""}`}
              code={room.code} questions={questions} aiRejectedQuestions={aiRejectedQuestions}
              aiRejectedCount={aiRejectedCount} canModerate={canModerate} canBan={canBan} closed={closed}
              sort={options.sort} view={view} atEnd={!nextCursor} />
            <FeedPages base={`/rooms/${room.code}`} cursor={options.cursor} nextCursor={nextCursor} sort={options.sort} view={view} />
          </Panel></div>}

          {/* Closed rooms have one rendition in Report, with reveal controls.
              Reopening restores drafting and launching in the management panel. */}
          {surveysShown && <div data-section="surveys">{view === "audience"
            ? audienceSurveys(surveys, room.status).map(survey => <SurveyPreview key={survey.id} survey={survey} />)
            : <SurveysPanel code={room.code} roomStatus={room.status} surveys={surveys} />}</div>}

          <div data-section="settings"><PanelDisclosure title="Room settings" hint={canManage ? "Name, moderation, description" : "Moderation and room details"}>
            {canManage && <PanelPane divided>{prepared
              ? <PreparedRoomEditor code={room.code} name={room.name}
                  startsAt={room.startsAt && room.startsTz ? instantToWallTime(room.startsAt, room.startsTz) : ""} startsTz={room.startsTz} />
              : <RoomNameEditor code={room.code} name={room.name} />}</PanelPane>}
            <RoomModeration code={room.code} moderated={room.moderated} moderation={room.moderation}
              canManage={canManage} />
            <RoomDescription code={room.code} description={room.description} canManage={canManage} />
          </PanelDisclosure></div>
        </ConsoleSections>

        <PageFoot>
          <Icon glyph={Trash} size={13} />{" "}
          {/* Every branch here is split on `canManage` for the same reason the
              open one is: export is `room:manage` and opening a prepared room
              is `room:manage`, so the undivided sentences promised a moderator
              two things the server would refuse them — on a screen that had
              already worked out, one line above, that the two roles need
              different words. (`2026-09-17`, reading the sweep: found in the
              moderator's closed console, which the testing policy records as a screen we
              ship, test and had never once photographed.) */}
          {prepared
            ? canManage
              ? "Share the link in advance. Nobody can join until you open the room."
              : "Share the link in advance. Nobody can join until an administrator opens the room."
            : open
            ? canManage
              ? "Closing stops questions, votes and survey answers. Nothing is deleted, and you can reopen."
              : "Moderating changes what the room sees. Only an administrator can close or reopen it."
            : canManage
            ? "The Q&A remains available to read and export. You can reopen the room."
            : "The Q&A remains available to read. Only an administrator can export it or reopen the room."}
        </PageFoot>
      </Page>
    </Screen>
  );
}
