import {
  Meter, Meters, Panel, PanelHead, PanelNote, PanelPane,
  PanelSubtitle, PanelTitle, Stack, Survey,
} from "@/components/kit";
import { engagementLabel, type RoomReport as Report } from "@/lib/room-report";
import { screenBatch } from "@/lib/surveys";
import { ClosedSurveyScreens } from "./ClosedSurveyScreens";
import { WordCloudSubmissions } from "./WordCloudSubmissions";

/** Current member aggregates, independent of survey management or public reveal.
 * The caller mounts this on the closed console only, after room:read. */
export function RoomReport({ report, code, canSurvey }: { report: Report; code: string; canSurvey: boolean }) {
  const onScreens = new Set(screenBatch(report.surveys).map(survey => survey.id));
  return <Panel labelledBy="room-report-title">
    <PanelHead><PanelTitle id="room-report-title">Report</PanelTitle></PanelHead>
    <PanelPane><Stack>
      <Meters cols={2}>
        <Meter label="Participants" value={report.participants} />
        <Meter label="Engagement" value={engagementLabel(report)} foot={`${report.engaged} of ${report.participants} engaged`} />
      </Meters>
      <PanelNote>Figures are current. Moderation after closing can change them.</PanelNote>
      <PanelNote>Someone is counted when they ask, vote, set a name or answer a survey — even if that action was then refused. A phone that only read the room is not counted.</PanelNote>
      <PanelNote>Engaged counts each of them once, for asking, holding a vote now, or answering a survey.</PanelNote>
    </Stack></PanelPane>
    <PanelPane divided><Stack>
      <PanelSubtitle>Questions</PanelSubtitle>
      <Meters quiet>
        <Meter label="Approved" value={report.questions.approved} />
        <Meter label="Answered" value={report.questions.answered} />
        <Meter label="Waiting" value={report.questions.waiting} />
        <Meter label="Hidden" value={report.questions.hidden} />
      </Meters>
    </Stack></PanelPane>
    <PanelPane divided><Stack>
      <PanelSubtitle>Participation</PanelSubtitle>
      <Meters cols={3} quiet>
        <Meter label="Upvotes" value={report.upvotes} />
        <Meter label="Askers" value={report.askers} />
        <Meter label="Voting now" value={report.votingNow} />
      </Meters>
      <PanelNote>Upvotes exclude hidden questions. Askers include participants whose questions are hidden. Voting now counts participants who currently hold a vote, including on hidden or answered questions; it does not count past votes.</PanelNote>
    </Stack></PanelPane>
    <PanelPane divided><Stack>
      <PanelSubtitle>Survey results</PanelSubtitle>
      {report.surveys.length === 0 ? <PanelNote>No surveys in this room.</PanelNote> : report.surveys.map(survey =>
        <Survey key={survey.id} collapsible
          {...survey} headingId={`report-survey-${survey.id}`}>
          {/* A draft has no results to reveal, and the panel that edits, launches
              and deletes one is not on a closed console. Say where it went:
              without this the card carries nothing and answers nothing. The note
              needs no permission — it states where the controls are, and the
              controls themselves stay gated wherever they are. */}
          {survey.status === "draft"
            ? <PanelNote>Never launched, so it has no results. Drafts are managed on an open room.</PanelNote>
            : canSurvey && <ClosedSurveyScreens code={code} surveyId={survey.id} resultsPublic={survey.resultsPublic} current={onScreens.has(survey.id)} />}
          {canSurvey && survey.kind === "word_cloud" && survey.status !== "draft" && <WordCloudSubmissions code={code} survey={survey} />}
        </Survey>)}
    </Stack></PanelPane>
  </Panel>;
}
