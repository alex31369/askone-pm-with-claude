"use client";

import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { X } from "lucide-react";
import { useSurveyActions } from "./SurveyActions";
import { attempt } from "@/lib/action-call";
import { MAX_SURVEY_OPTION, MAX_SURVEY_OPTIONS, MAX_SURVEY_QUESTION, MIN_SURVEY_OPTIONS } from "@/lib/limits";
import { newSurveyInput, surveyInput, type SurveyInput } from "@/lib/validation";
import { Btn, Check, Cluster, Field, FieldError, FieldGroup, FieldLine, Icon, Label, MonoAction, Stack, TabChoice, TabsChoice } from "@/components/kit";

export function SurveyEditor({ code, surveyId, initial, done }: {
  code: string; surveyId?: string; initial?: SurveyInput; done: () => void;
}) {
  const { createSurvey, updateSurvey } = useSurveyActions();
  const [input, setInput] = useState<SurveyInput>(initial ?? newSurveyInput("choice"));
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const request = useRef<string | null>(null);
  const router = useRouter();
  const quiz = input.kind === "choice" && input.correctOption !== null;
  const drafts = useRef<Partial<Record<"choice" | "rating" | "quiz" | "word_cloud", SurveyInput>>>({});
  function chooseType(type: "choice" | "rating" | "quiz" | "word_cloud") {
    const current = input.kind !== "choice" ? input.kind : quiz ? "quiz" : "choice";
    if (type === current) return;
    drafts.current[current] = input;
    change(drafts.current[type] ?? newSurveyInput(type));
  }

  function change(next: SurveyInput) {
    request.current = null;
    setInput(next);
  }
  function save() {
    if (pending) return;
    const parsed = surveyInput.safeParse(input);
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? "Check the question and survey settings.");
      return;
    }
    const requestId = request.current ??= crypto.randomUUID();
    setError(null);
    start(async () => {
      const result = await attempt(() => surveyId
        ? updateSurvey(code, surveyId, parsed.data) : createSurvey(code, parsed.data, requestId));
      if ("error" in result) { setError(result.error); return; }
      request.current = null;
      router.refresh();
      done();
    });
  }
  return <Field as="form" inline stacked aria-label={surveyId ? "Edit survey" : "New survey"}
    onSubmit={(event) => { event.preventDefault(); save(); }}
    input={<>
      <Stack gap="var(--s-2)">
        <Label>Survey type</Label>
        <TabsChoice label="Survey type">
          <TabChoice selected={input.kind === "choice" && !quiz} disabled={pending} onClick={() => chooseType("choice")}>Choice</TabChoice>
          <TabChoice selected={input.kind === "rating"} disabled={pending} onClick={() => chooseType("rating")}>Rating</TabChoice>
          <TabChoice selected={quiz} disabled={pending} onClick={() => chooseType("quiz")}>Quiz</TabChoice>
          <TabChoice selected={input.kind === "word_cloud"} disabled={pending} onClick={() => chooseType("word_cloud")}>Word cloud</TabChoice>
        </TabsChoice>
      </Stack>
      <FieldGroup label="Survey question">
        <FieldLine name="question" aria-label="Survey question" maxLength={MAX_SURVEY_QUESTION} value={input.question}
          disabled={pending} onChange={(event) => change({ ...input, question: event.target.value })} autoFocus />
      </FieldGroup>
      {input.kind === "rating" ? <>
        <Stack gap="var(--s-2)">
          <Label>Rating range</Label>
          <TabsChoice label="Rating range">
            <TabChoice selected={input.range === 5} disabled={pending} onClick={() => change({ ...input, range: 5 })}>1–5</TabChoice>
            <TabChoice selected={input.range === 10} disabled={pending} onClick={() => change({ ...input, range: 10 })}>1–10</TabChoice>
          </TabsChoice>
        </Stack>
        <FieldGroup label="Low end label (optional)">
          <FieldLine aria-label="Low end label (optional)" value={input.ratingMinLabel} maxLength={MAX_SURVEY_OPTION}
            disabled={pending} onChange={event => change({ ...input, ratingMinLabel: event.target.value })} />
        </FieldGroup>
        <FieldGroup label="High end label (optional)">
          <FieldLine aria-label="High end label (optional)" value={input.ratingMaxLabel} maxLength={MAX_SURVEY_OPTION}
            disabled={pending} onChange={event => change({ ...input, ratingMaxLabel: event.target.value })} />
        </FieldGroup>
      </> : input.kind === "choice" ? <>
        {!quiz && <Stack gap="var(--s-2)">
          <Label>Survey mode</Label>
          <TabsChoice label="Survey mode">
            <TabChoice selected={input.mode === "single"} disabled={pending} onClick={() => change({ ...input, mode: "single" })}>Single choice</TabChoice>
            <TabChoice selected={input.mode === "multiple"} disabled={pending} onClick={() => change({ ...input, mode: "multiple" })}>Multiple choice</TabChoice>
          </TabsChoice>
        </Stack>}
        {input.options.map((option, index) => <Stack key={index} gap="var(--s-2)">
          <FieldGroup label={`Option ${index + 1}`} action={input.options.length > MIN_SURVEY_OPTIONS &&
            <MonoAction type="button" icon disabled={pending || input.correctOption === index} aria-label={`Remove option ${index + 1}`}
              title={input.correctOption === index ? "Mark another option correct before removing this one" : undefined}
              onClick={() => change({ ...input, options: input.options.filter((_, at) => at !== index),
                correctOption: input.correctOption === null ? null : input.correctOption === index ? 0 : input.correctOption > index ? input.correctOption - 1 : input.correctOption })}>
              <Icon glyph={X} />
            </MonoAction>}>
            <FieldLine name={`option-${index}`} aria-label={`Option ${index + 1}`} maxLength={MAX_SURVEY_OPTION} value={option}
              disabled={pending} onChange={event => change({ ...input, options: input.options.map((value, at) => at === index ? event.target.value : value) })} />
          </FieldGroup>
          {quiz && <Check type="radio" name="correct-option" label={`Option ${index + 1} is correct`}
            checked={input.correctOption === index} disabled={pending} onChange={() => change({ ...input, correctOption: index })} />}
        </Stack>)}
        <Cluster><Btn type="button" variant="ghost" tap disabled={pending || input.options.length >= MAX_SURVEY_OPTIONS}
          onClick={() => change({ ...input, options: [...input.options, `Option ${input.options.length + 1}`] })}>Add option</Btn></Cluster>
      </> : null}
      <Check label="Participants see results" name="resultsPublic" checked={input.resultsPublic} disabled={pending}
        onChange={(event) => change({ ...input, resultsPublic: event.target.checked })} />
    </>}
    send={<Cluster>
      <Btn type="submit" variant="primary" tap disabled={pending}>{surveyId ? "Save survey" : "Create survey"}</Btn>
      <Btn type="button" variant="ghost" tap disabled={pending} onClick={done}>Cancel</Btn>
    </Cluster>}
    meta={<>
      <span>{input.question.length}/{MAX_SURVEY_QUESTION} characters{input.kind === "choice" ? ` · ${MIN_SURVEY_OPTIONS}–${MAX_SURVEY_OPTIONS} options · up to ${MAX_SURVEY_OPTION} characters each` : input.kind === "rating" ? " · One rating per participant" : " · One response of 1–40 characters per participant"}</span>
      {input.kind === "word_cloud"
        ? <span>The question freezes when launched. Responses appear immediately; you can hide any response. When results are shared, everyone sees the live cloud. Hiding results takes the words off the room&rsquo;s phones and the projector while the survey is live &mdash; people can still respond &mdash; and removes the public card once it is closed.</span>
        : <span>Choices freeze when launched. You can reveal or hide results at any time; while a survey is live, revealed results reach only the participants who have answered it.</span>}
      {quiz && <span>The correct answer is shown after the quiz closes, only while results are shared.</span>}
      {pending && <span role="status">Saving survey…</span>}
      {error && <span role="alert"><FieldError>{error}</FieldError></span>}
    </>} />;
}
