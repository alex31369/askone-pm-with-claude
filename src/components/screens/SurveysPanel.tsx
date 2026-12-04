"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import type { ActionResult } from "@/app/actions";
import { useSurveyActions } from "./SurveyActions";
import { attempt } from "@/lib/action-call";
import { MAX_SURVEYS_PER_ROOM } from "@/lib/limits";
import { screenBatch, type Survey as SurveyData } from "@/lib/surveys";
import type { SurveyInput } from "@/lib/validation";
import type { Room } from "@/lib/rooms";
import { Btn, Check, Cluster, FieldError, MonoAction, More, Panel, PanelCount, PanelHead, PanelPane, PanelTitle, Stack, Survey } from "@/components/kit";
import { ClosedSurveyScreens } from "./ClosedSurveyScreens";
import { SurveyEditor } from "./SurveyEditor";
import { WordCloudSubmissions } from "./WordCloudSubmissions";

/** `closedNote` is what a draft says when the room is not open. A member room
 *  can be reopened; an anonymous Zoom room cannot, so it passes its own. */
export function SurveysPanel({ code, roomStatus, surveys, closedNote = "Open the room to launch this survey." }: {
  code: string; roomStatus: Room["status"]; surveys: SurveyData[]; closedNote?: string;
}) {
  const [editor, setEditor] = useState<{ key: string; initial?: SurveyInput } | null>(null);
  // The surveys that existed when the host last finished the new-survey
  // editor: one that appears after it is theirs, and opens rather than folds,
  // so Launch is not behind a second tap (review round 1, `2026-11-07`).
  const [before, setBefore] = useState<ReadonlySet<string> | null>(null);
  const sorted = [...surveys].sort((a, b) => Number(b.status === "live") - Number(a.status === "live") || a.position - b.position || a.id.localeCompare(b.id));
  const atLimit = surveys.length >= MAX_SURVEYS_PER_ROOM;
  const onScreens = new Set(screenBatch(surveys).map(survey => survey.id));
  return <Panel>
    <PanelHead><PanelTitle>Surveys</PanelTitle><PanelCount>{surveys.length}</PanelCount>
      {!editor && roomStatus !== "closed" && <Cluster push><Btn variant="ghost" tap disabled={atLimit} onClick={() => setEditor({ key: crypto.randomUUID() })}>New survey</Btn></Cluster>}
    </PanelHead>
    <PanelPane><Stack>
      {sorted.map((survey) => <SurveyRow key={survey.id} code={code} survey={survey} roomStatus={roomStatus} closedNote={closedNote}
        fresh={before !== null && !before.has(survey.id)} current={onScreens.has(survey.id)} atLimit={atLimit} duplicate={() => setEditor({ key: crypto.randomUUID(), initial: editable(survey) })} />)}
      {surveys.length === 0 && <span>{roomStatus === "closed" ? closedNote
        : "No surveys yet. Prepare a choice, rating, quiz or word cloud, then launch it when the room is open."}</span>}
      {editor && <SurveyEditor key={editor.key} code={code} initial={editor.initial} done={() => {
        setEditor(null);
        setBefore(new Set(surveys.map(survey => survey.id)));
      }} />}
      {atLimit && <span>All {MAX_SURVEYS_PER_ROOM} survey slots are in use. Delete a draft to make room.</span>}
    </Stack></PanelPane>
  </Panel>;
}

function SurveyRow({ code, survey, roomStatus, fresh, current, atLimit, duplicate, closedNote }: {
  code: string; survey: SurveyData; roomStatus: Room["status"]; fresh: boolean; current: boolean; atLimit: boolean; duplicate: () => void; closedNote: string;
}) {
  const { closeSurvey, deleteSurvey, launchSurvey, setSurveyResultsPublic } = useSurveyActions();
  const [editing, setEditing] = useState(false);
  const [edited, setEdited] = useState(false);
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const router = useRouter();
  function run(action: () => Promise<ActionResult>) {
    setError(null);
    start(async () => {
      const result = await attempt(action);
      if ("error" in result) setError(result.error);
      else router.refresh();
    });
  }
  // Closed and draft surveys fold to one line and open on demand (owner,
  // `2026-11-07`, design review call 3); a draft being edited stays open, and
  // so does one the host just created or finished editing, whose next step is
  // usually Launch (review round 1).
  return <Survey {...survey} collapsible={survey.status !== "live" && !editing} open={fresh || edited}>
    {editing && survey.status === "draft" ? <SurveyEditor code={code} surveyId={survey.id} initial={editable(survey)} done={() => { setEditing(false); setEdited(true); }} /> : <>
      {/* Once closed, the same flag decides whether the card is on a screen at
          all, so it becomes the control that takes the card down. */}
      {survey.status === "closed"
        ? <ClosedSurveyScreens code={code} surveyId={survey.id} resultsPublic={survey.resultsPublic} current={current}>
            {roomStatus === "open" && <More disabled={pending}>
              {({ close }) => <MonoAction btn disabled={atLimit} onClick={() => { close(); duplicate(); }}>Duplicate as a draft in this room</MonoAction>}
            </More>}
          </ClosedSurveyScreens>
        : <Check label="Participants see results" checked={survey.resultsPublic} disabled={pending}
            onChange={(event) => { const value = event.target.checked; run(() => setSurveyResultsPublic(code, survey.id, value)); }} />}
      {/* The tick reads as "the room sees the totals now", and while the survey
          is live it does not mean that: SQL withholds them from anyone who has
          not answered, and the projector has no visitor at all. Said here, on
          the control, rather than left for the host to discover on the wall.
          A draft has nothing to show yet and a closed survey does show everyone,
          so the sentence belongs to the live state alone. */}
      {survey.kind !== "word_cloud" && survey.resultsPublic && survey.status === "live" &&
        <span>Only participants who have answered see them. The projector shows the totals when you close the survey.</span>}
      {survey.kind === "choice" && survey.correctOptionId && survey.status !== "closed" &&
        <span>The correct answer is shown after the quiz closes, only while results are shared.</span>}
      {/* The cloud's three states say different things, and the draft has no
          submissions list to point at, so it promises no control. While the
          survey is live the tick governs the words alone and the question stays
          answerable; once it is closed the screens control above governs the
          whole card. */}
      {survey.kind === "word_cloud" && <>
        {survey.status === "draft"
          ? <span>Nothing reaches the room until you launch this survey.</span>
          : survey.status === "live"
            ? <span>{survey.resultsPublic
                ? "Everyone sees the live cloud, including the projector."
                : "The words are hidden from participants and the projector, and the question stays answerable."} Responses appear immediately; hide any response below.</span>
            : <span>Hide any response below.</span>}
        {survey.status !== "draft" && <WordCloudSubmissions code={code} survey={survey} />}
      </>}
      {survey.status !== "closed" && <Cluster>
        {survey.status === "live" && <Btn variant="ghost" tap disabled={pending} onClick={() => run(() => closeSurvey(code, survey.id))}>Close survey</Btn>}
        {survey.status === "draft" && <>
          <Btn variant="ghost" tap disabled={pending} onClick={() => setEditing(true)}>Edit</Btn>
          <Btn variant="primary" tap disabled={pending || roomStatus !== "open"}
            title={roomStatus !== "open" ? closedNote : undefined}
            onClick={() => run(() => launchSurvey(code, survey.id))}>Launch</Btn>
          <More disabled={pending}>{({ confirm }) => <MonoAction btn danger onClick={() => confirm({
            label: "Delete survey", title: "Delete this draft survey?", description: "Its question and options will be removed.",
            action: "Delete", danger: true, onConfirm: () => run(() => deleteSurvey(code, survey.id)),
          })}>Delete survey</MonoAction>}</More>
        </>}
      </Cluster>}
      {survey.status === "draft" && roomStatus !== "open" && <span>{closedNote}</span>}
    </>}
    {error && <span role="alert"><FieldError>{error}</FieldError></span>}
  </Survey>;
}

function editable(survey: SurveyData): SurveyInput {
  if (survey.kind === "word_cloud") return { kind: "word_cloud", mode: null, question: survey.question, resultsPublic: survey.resultsPublic };
  if (survey.kind === "rating") return { kind: "rating", question: survey.question, mode: "single", resultsPublic: survey.resultsPublic,
    range: survey.options.length === 10 ? 10 : 5, ratingMinLabel: survey.ratingMinLabel ?? "", ratingMaxLabel: survey.ratingMaxLabel ?? "" };
  return { kind: "choice", question: survey.question, mode: survey.mode, resultsPublic: survey.resultsPublic,
    options: survey.options.map((option) => option.label), correctOption: survey.correctOptionId === null ? null : survey.options.findIndex(option => option.id === survey.correctOptionId) };
}
