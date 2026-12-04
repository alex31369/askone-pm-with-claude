import { hasPermission } from "@/lib/authz";
import { currentCaller } from "@/lib/session";
import { resolveRoom } from "@/lib/rooms";
import { db } from "@/lib/db";
import { MAX_SURVEYS_PER_ROOM } from "@/lib/limits";
import { surveyResultsForRoom } from "@/lib/member-surveys";
import { rateLimit } from "@/lib/rate-limit";
import { SURVEYS_CSV_HEADER, surveyCsvRow } from "@/lib/export";
import { roomExportFile } from "@/lib/export-name";

export const dynamic = "force-dynamic";

export async function GET(_request: Request, { params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  if (!/^[A-Za-z0-9]{6}$/.test(code)) return new Response("Not found", { status: 404 });
  const resolved = await resolveRoom(code);
  const caller = await currentCaller();
  if (!resolved || !hasPermission(resolved.workspace, caller, "room:manage")) return new Response("Not found", { status: 404 });
  const limited = await rateLimit(resolved.workspace.id, caller!.userId, "export", 10);
  if (limited) return new Response(limited.error, { status: 429, headers: { "Retry-After": String(limited.retryAfter) } });

  const { data, error } = await db().from("surveys")
    .select("id,position,question,status,mode,results_public,kind,correct_option_id,rating_min_label,rating_max_label")
    .eq("room_id", resolved.room.id).order("position").order("id").limit(MAX_SURVEYS_PER_ROOM);
  if (error) throw error;
  const surveys = data ?? [];
  const encoder = new TextEncoder();
  let index = 0;
  let started = false;
  const body = new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        if (!started) { controller.enqueue(encoder.encode("\uFEFF" + SURVEYS_CSV_HEADER)); started = true; }
        if (index >= surveys.length) { controller.close(); return; }
        const survey = surveys[index++];
        const results = await surveyResultsForRoom(resolved, caller!, survey.id);
        if (results.kind === "word_cloud") for (const word of results.words) controller.enqueue(encoder.encode(surveyCsvRow({
          position: survey.position, question: survey.question, status: survey.status, mode: null,
          resultsPublic: survey.results_public, option: "", count: word.count, respondents: results.respondents,
          kind: "word_cloud", score: null, correct: null, average: null, response: word.word,
        })));
        for (const option of results.options) controller.enqueue(encoder.encode(surveyCsvRow({
          position: survey.position, question: survey.question, status: survey.status,
          mode: survey.mode, resultsPublic: survey.results_public, option: option.label,
          count: option.count, respondents: results.respondents,
          kind: survey.kind, score: results.kind === "rating" && "score" in option ? option.score : null,
          correct: survey.correct_option_id ? option.id === survey.correct_option_id : null,
          average: results.kind === "rating" ? results.average : null,
          lowLabel: survey.rating_min_label, highLabel: survey.rating_max_label,
        })));
        if (index >= surveys.length) controller.close();
      } catch { controller.error(new Error("Export could not be completed. Please retry.")); }
    },
  });
  return new Response(body, { headers: {
    "Content-Type": "text/csv; charset=utf-8",
    "Content-Disposition": roomExportFile(resolved.room, "surveys").contentDisposition,
    "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff",
  } });
}
