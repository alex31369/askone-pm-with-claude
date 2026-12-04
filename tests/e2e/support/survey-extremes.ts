import { createHash, randomUUID } from "node:crypto";
import { rpc } from "./seeded";

/** Real answers at 4%, 100% and 0% in one multiple-choice survey. Shared by
 * geometry tests and captures so neither quietly loses the short-fill case. */
export async function answerSurveyExtremes(roomId: string, surveyId: string, options: string[]) {
  if (options.length !== 3) throw new Error("Result extremes need exactly three choices.");
  for (let index = 0; index < 25; index++) {
    const [person] = await rpc("join_room", { p_room_id: roomId,
      p_token_hash: createHash("sha256").update(randomUUID()).digest("hex") });
    await rpc("answer_survey", { p_survey_id: surveyId, p_participant_id: person.id,
      p_option_ids: index === 0 ? options.slice(0, 2) : [options[1]] });
  }
}
