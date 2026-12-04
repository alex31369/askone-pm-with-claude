import { apiFailure, apiJson, apiMethodNotAllowed } from "@/lib/api-contract";
import { apiWriteRequest } from "@/lib/api-transport";
import { apiCloseSurvey } from "@/lib/host-api";
import { restCall } from "@/lib/mcp-call-log";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const ROUTE = "/api/v1/rooms/{code}/surveys/{survey_id}/close";
export function POST(request: Request, context: { params: Promise<{ code: string; surveyId: string }> }) {
  return restCall(request, ROUTE, "close_survey", async log => {
    try {
      const { principal, input } = await apiWriteRequest(request, log.seen);
      const { code, surveyId } = await context.params;
      return apiJson(await apiCloseSurvey(principal, code, surveyId, input));
    } catch (error) { return apiFailure(error); }
  });
}
export const GET = (request: Request) => restCall(request, ROUTE, null, () => apiMethodNotAllowed("POST"));
export { GET as HEAD, GET as PUT, GET as PATCH, GET as DELETE, GET as OPTIONS };
