"use client";
import { Btn, Field, FieldGroup, FieldLine, Survey } from "@/components/kit";
import { publicSurveyDisplay, type PublicSurvey } from "@/lib/surveys";

/** The same card as the phone, with inert controls and no mutation callbacks. */
export function SurveyPreview({ survey }: { survey: PublicSurvey }) {
  const live = survey.status === "live";
  const caption = !live ? "Results shared with the room"
    : survey.disclosure.state === "private" ? "Waiting for answers"
    : survey.disclosure.state === "withheld" ? "Results appear after you answer"
    : "Responses shared with the room";
  return <Survey id={survey.id} headingId={`preview-${survey.id}`} question={survey.question} status={survey.status}
    {...publicSurveyDisplay(survey)}
    choices={live && survey.kind !== "word_cloud" ? { selected: [], disabled: true, onChange: () => {} } : undefined}>
    {live && survey.kind === "word_cloud" && <Field inline stacked
      input={<FieldGroup label="Your response"><FieldLine aria-label="Your response" value="" disabled /></FieldGroup>}
      send={<Btn variant="primary" tap disabled>Answer</Btn>} />}
    <span>{caption}</span>
    {live && survey.kind !== "word_cloud" && <Btn variant="primary" tap disabled>Answer</Btn>}
  </Survey>;
}
