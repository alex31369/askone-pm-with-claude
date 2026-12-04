"use client";

import { useState } from "react";
import { Btn, Field, FieldError, FieldGroup, FieldLine, Survey } from "@/components/kit";
import { publicSurveyDisplay, type PublicSurvey } from "@/lib/surveys";
import { surveyText } from "@/lib/validation";

/** The snapshot's mine is authoritative after each poll; local selection is
 * only the unsent draft. Key this by survey id when the host changes surveys. */
export function AudienceSurvey({ survey, pending, roomOpen, error, answer, answerText }: {
  survey: PublicSurvey;
  pending: boolean;
  roomOpen: boolean;
  error: string | null;
  answer: (optionIds: string[]) => void;
  answerText?: (text: string) => void;
}) {
  const [selected, setSelected] = useState<string[]>([]);
  const [text, setText] = useState("");
  if (survey.kind === "word_cloud") return <Survey id={survey.id} question={survey.question} status={survey.status} {...publicSurveyDisplay(survey)}>
    {roomOpen && survey.status === "live" && !survey.answered && <Field as="form" inline stacked aria-label="Word-cloud response"
      onSubmit={event => { event.preventDefault(); if (!pending && surveyText.safeParse(text).success) answerText?.(text); }}
      input={<FieldGroup label="Your response"><FieldLine aria-label="Your response" value={text} disabled={pending}
        onChange={event => setText(event.target.value)} /></FieldGroup>}
      send={<Btn type="submit" variant="primary" tap disabled={pending || !surveyText.safeParse(text).success}>Answer</Btn>}
      meta={<span>1–40 characters. One response per participant; you cannot change it after answering.</span>} />}
    {survey.answered && <span>Thanks — your response is saved.</span>}
    {pending && <span role="status">Saving answer…</span>}
    {error && <span role="alert"><FieldError>{error}</FieldError></span>}
  </Survey>;
  const answered = survey.mine.length > 0;
  const mayAnswer = roomOpen && survey.status === "live" && !answered;
  return <Survey id={survey.id} question={survey.question} status={survey.status}
    {...publicSurveyDisplay(survey)} mine={survey.mine}
    choices={mayAnswer ? {
      selected, disabled: pending,
      onChange: (id) => setSelected((current) => survey.mode === "single" ? [id] : current.includes(id) ? current.filter((value) => value !== id) : [...current, id]),
    } : undefined}>
    {mayAnswer && <>
      <span>{survey.mode === "single" ? "Choose one answer. You cannot change it after answering." : "Choose one or more answers. You cannot change them after answering."}</span>
      <Btn variant="primary" tap disabled={pending || selected.length === 0} onClick={() => answer(selected)}>Answer</Btn>
    </>}
    {answered && survey.disclosure.state === "private" && <span>Thanks — the results are hidden unless the host shares them</span>}
    {pending && <span role="status">Saving answer…</span>}
    {error && <span role="alert"><FieldError>{error}</FieldError></span>}
  </Survey>;
}
