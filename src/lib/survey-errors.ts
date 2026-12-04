/* What a refused survey write says to the person who tried it. One module,
   because the member console and the anonymous Zoom host panel both write
   surveys through the same SQL, and two copies of these sentences would
   drift. `not_found` is the caller's to turn into its own
   refusal: a 404 on the console, a reload prompt in the Zoom panel. */
export function surveyErrorMessage(error: { message: string; code?: string }): string | "not_found" | null {
  if (error.code === "PT404" || error.message.includes("survey_not_found") || error.message.includes("room_not_found")) return "not_found";
  if (error.message.includes("survey_limit_reached")) return "This room already has 50 surveys. Delete a draft before adding another.";
  if (error.message.includes("survey_not_draft")) return "Only a draft survey can be edited, launched or deleted. Refresh to see its current state.";
  if (error.message.includes("survey_not_live")) return "This survey is not live.";
  if (error.message.includes("room_not_open")) return "Open the room before launching a survey.";
  if (error.message.includes("invalid_survey_options")) return "Use 2–8 different options, each between 1 and 80 characters.";
  return null;
}

export const INVALID_SURVEY = "Check the question and survey settings. Choice surveys need 2–8 distinct choices; ratings use 1–5 or 1–10.";
