import { apiFailure, apiJson, apiMethodNotAllowed } from "@/lib/api-contract";
import { apiWriteRequest } from "@/lib/api-transport";
import { apiAnswerQuestion } from "@/lib/host-api";
import { restCall } from "@/lib/mcp-call-log";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const ROUTE = "/api/v1/rooms/{code}/questions/{question_id}/answer";
export function POST(request: Request, context: { params: Promise<{ code: string; questionId: string }> }) {
  return restCall(request, ROUTE, "answer_question", async log => {
    try {
      const { principal, input } = await apiWriteRequest(request, log.seen);
      const { code, questionId } = await context.params;
      return apiJson(await apiAnswerQuestion(principal, code, questionId, input));
    } catch (error) { return apiFailure(error); }
  });
}
export const GET = (request: Request) => restCall(request, ROUTE, null, () => apiMethodNotAllowed("POST"));
export { GET as HEAD, GET as PUT, GET as PATCH, GET as DELETE, GET as OPTIONS };
