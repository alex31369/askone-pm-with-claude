import { z } from "zod";
import { askQuestion, setVote, setDisplayName, answerSurvey, answerWordCloud } from "@/app/actions";
import { assertSameOrigin } from "@/lib/request";
import { surveyAnswer, wordCloudAnswer } from "@/lib/validation";
import { prepareVisitor } from "@/lib/visitor";

const actionSchema = z.discriminatedUnion("action", [
  // Cookie bootstrap. A Server Action that sets a cookie makes Next re-render
  // the whole page on the server and ship it back (`07-mutating-data.md`), so
  // every audience member's first visit paid a second full render, with its
  // database reads, just after hydration. A route handler sets the same cookie
  // and nothing else happens. It still only issues the cookie: no admission.
  z.object({ action: z.literal("prepare") }),
  z.object({ action: z.literal("ask"), text: z.string().max(300), requestId: z.uuid() }),
  z.object({ action: z.literal("vote"), questionId: z.uuid(), voted: z.boolean() }),
  z.object({ action: z.literal("name"), name: z.string().max(24) }),
  surveyAnswer.extend({ action: z.literal("answer") }),
  wordCloudAnswer.extend({ action: z.literal("word_cloud") }),
]);
export async function POST(request: Request, { params }: { params: Promise<{ code: string }> }) {
  try { await assertSameOrigin(); } catch { return Response.json({ error: "Origin refused." }, { status: 403 }); }
  const { code } = await params;
  if (!/^[A-Za-z0-9]{6}$/.test(code)) return Response.json({ error: "Room not found." }, { status: 404 });
  // Bound the body even if Content-Length is absent or dishonest.
  let body = "";
  const reader = request.body?.getReader();
  if (!reader) return Response.json({ error: "Invalid action." }, { status: 400 });
  const decoder = new TextDecoder();
  let bytes = 0;
  while (true) {
    const chunk = await reader.read();
    if (chunk.done) break;
    bytes += chunk.value.byteLength;
    if (bytes > 4096) { await reader.cancel(); return Response.json({ error: "Request too large." }, { status: 413 }); }
    body += decoder.decode(chunk.value, { stream: true });
  }
  body += decoder.decode();
  let input;
  try { input = actionSchema.safeParse(JSON.parse(body)); } catch { return Response.json({ error: "Invalid action." }, { status: 400 }); }
  if (!input.success) return Response.json({ error: "Invalid action." }, { status: 400 });
  const data = input.data;
  if (data.action === "prepare") {
    await prepareVisitor();
    return Response.json({ ok: true }, { headers: { "Cache-Control": "no-store" } });
  }
  const result = data.action === "ask" ? await askQuestion(code, data.text, data.requestId)
    : data.action === "vote" ? await setVote(code, data.questionId, data.voted)
    : data.action === "answer" ? await answerSurvey(code, data.surveyId, data.optionIds)
    : data.action === "word_cloud" ? await answerWordCloud(code, data.surveyId, data.text)
    : await setDisplayName(code, data.name);
  const retryAfter = "error" in result ? result.retryAfter : undefined;
  // Keep this transport's success allowlist independent of the action's wider
  // shared result type: a future action field must not reveal private counts.
  //
  // Answering is the one success that carries a body, and it carries exactly one
  // named field. `survey` is not assembled here — it is what `roomView` read back
  // out of `public_room_snapshot` under *this* visitor's token hash, so the three
  // shapes in `toPublicSurvey` decide what is in it, the same as on every poll.
  // Naming the field rather than spreading the result is the whole point: this
  // line still cannot be widened by something added to `ActionResult` elsewhere,
  // which is what the paragraph above was written to prevent.
  const response = (data.action === "answer" || data.action === "word_cloud") && !("error" in result)
    ? { ok: true, survey: "survey" in result ? result.survey : null }
    : result;
  return Response.json(response, { status: retryAfter ? 429 : "error" in result ? 400 : 200,
    headers: { "Cache-Control": "no-store", ...(retryAfter ? { "Retry-After": String(retryAfter) } : {}) } });
}
