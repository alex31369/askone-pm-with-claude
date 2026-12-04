import { z } from "zod";
import { MAX_SURVEYS_PER_ROOM } from "./limits";
import { memberSurvey } from "./surveys";

const count = z.number().int().nonnegative();

/** Member-only aggregate allowlist. Identities, answer rows and future RPC
 * fields never become report props. Survey counts include private results. */
export const roomReport = z.object({
  participants: count,
  engaged: count,
  engagedPercent: z.number().min(0).max(100).nullable(),
  questions: z.object({ approved: count, answered: count, waiting: count, hidden: count }),
  upvotes: count,
  askers: count,
  votingNow: count,
  surveys: z.array(memberSurvey).max(MAX_SURVEYS_PER_ROOM),
}).refine(value => value.engaged <= value.participants
  && (value.participants === 0 ? value.engagedPercent === null : value.engagedPercent !== null),
{ message: "Invalid engagement denominator" });

export type RoomReport = z.infer<typeof roomReport>;

/** SQL owns the percentage. A room with no admitted participants has no ratio. */
export function engagementLabel(report: Pick<RoomReport, "participants" | "engagedPercent">): string {
  return report.participants === 0 || report.engagedPercent === null
    ? "—" : `${Math.round(report.engagedPercent)}%`;
}
