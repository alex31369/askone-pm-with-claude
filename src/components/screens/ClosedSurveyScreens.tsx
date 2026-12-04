"use client";

import { useState, useTransition, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { useSurveyActions } from "./SurveyActions";
import { attempt } from "@/lib/action-call";
import { SURVEY_SCREENS } from "@/lib/surveys";
import { Btn, Cluster, FieldError } from "@/components/kit";

/** A closed survey stays on every phone and the wall until another survey
 * takes its place, so the host needs a way to take it down (owner, 2026-10-03).
 * Nothing is deleted: this is `results_public`, which for a closed survey
 * decides whether the card reaches a public surface at all,
 * and Show again puts it back. Only the batch the screens draw from can be on
 * one (`screenBatch`), so an older closed survey says so and offers nothing —
 * a button there would change a flag no screen reads. The caller checks
 * survey:manage; `children` joins the button's row. */
export function ClosedSurveyScreens({ code, surveyId, resultsPublic, current, children }: {
  code: string; surveyId: string; resultsPublic: boolean; current: boolean; children?: ReactNode;
}) {
  const { setSurveyResultsPublic } = useSurveyActions();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const router = useRouter();
  function show(value: boolean) {
    setError(null);
    start(async () => {
      const result = await attempt(() => setSurveyResultsPublic(code, surveyId, value));
      if ("error" in result) setError(result.error);
      else router.refresh();
    });
  }
  return <>
    <span>{!current ? SURVEY_SCREENS.superseded : resultsPublic ? SURVEY_SCREENS.on : SURVEY_SCREENS.off}</span>
    {(current || children) && <Cluster>
      {current && <Btn variant="ghost" tap disabled={pending} onClick={() => show(!resultsPublic)}>
        {resultsPublic ? "Remove from screens" : "Show again"}</Btn>}
      {children}
    </Cluster>}
    {error && <span role="alert"><FieldError>{error}</FieldError></span>}
  </>;
}
