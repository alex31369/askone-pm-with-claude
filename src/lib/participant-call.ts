import type { ActionResult, AnswerResult } from "@/app/actions";
// The transport is one shape; what comes back is the calling action's own type,
// because answering returns the survey it changed and nothing else does.
async function call<T = ActionResult>(code: string, body: object, embed = false): Promise<T> {
  const response = await fetch(`${embed ? "/embed" : ""}/r/${code}/participate`, { method: "POST", credentials: "same-origin",
    headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  if (!response.headers.get("content-type")?.includes("application/json")) throw new Error("unconfirmed");
  return await response.json() as T;
}
export const askQuestion = (code: string, text: string, requestId: string, embed = false) => call(code, { action: "ask", text, requestId }, embed);
export const setVote = (code: string, questionId: string, voted: boolean, embed = false) => call(code, { action: "vote", questionId, voted }, embed);
export const setDisplayName = (code: string, name: string, embed = false) => call(code, { action: "name", name }, embed);
export const answerSurvey = (code: string, surveyId: string, optionIds: string[], embed = false) => call<AnswerResult>(code, { action: "answer", surveyId, optionIds }, embed);
export const answerWordCloud = (code: string, surveyId: string, text: string, embed = false) => call<AnswerResult>(code, { action: "word_cloud", surveyId, text }, embed);

/** The web room's cookie bootstrap, on the same route as every other
 *  participant action. It was a Server Action, and a Server Action that sets a
 *  cookie re-renders the page on the server — a second full render of the room
 *  on every first visit, just after hydration (`2026-09-25`). */
export async function prepareParticipation(code: string): Promise<boolean> {
  const result = await call(code, { action: "prepare" });
  if ("error" in result) throw new Error(result.error);
  return true;
}

export async function prepareEmbedParticipation(): Promise<boolean> {
  for (const suffix of ["", "?check=1"]) {
    const response = await fetch(`/embed/visitor${suffix}`, { method: "POST", credentials: "same-origin" });
    if (!response.ok) throw new Error("Could not check cookies. Reload to try again.");
    const result = await response.json();
    if (suffix) return result.ready === true;
  }
  return false;
}
