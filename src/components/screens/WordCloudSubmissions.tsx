"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useSurveyActions } from "./SurveyActions";
import { attempt } from "@/lib/action-call";
import { Btn, FieldError, Label } from "@/components/kit";
import type { Survey } from "@/lib/surveys";

/** Mounted only under survey:manage. No names or public response identities. */
export function WordCloudSubmissions({ code, survey }: { code: string; survey: Extract<Survey, { kind: "word_cloud" }> }) {
  const { hideSurveyText } = useSurveyActions();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const router = useRouter();
  return <>
    <Label>Responses</Label>
    <ul className="survey__submissions">
      {survey.submissions.map(submission => <li key={submission.participantId} className={`survey__submission${submission.status === "hidden" ? " survey__submission--hidden" : ""}`}>
        <span className="survey__submission-text">{submission.text}</span>
        {submission.status === "hidden" ? <span>Hidden</span> : <Btn variant="ghost" tap disabled={pending}
          aria-label={`Hide response: ${submission.text}`} onClick={() => {
            setError(null);
            start(async () => {
              const result = await attempt(() => hideSurveyText(code, survey.id, submission.participantId));
              if ("error" in result) setError(result.error); else router.refresh();
            });
          }}>Hide</Btn>}
      </li>)}
    </ul>
    {error && <span role="alert"><FieldError>{error}</FieldError></span>}
  </>;
}
