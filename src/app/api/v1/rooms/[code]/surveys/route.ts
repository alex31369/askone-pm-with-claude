import { ApiError, apiFailure, apiJson, apiMethodNotAllowed } from "@/lib/api-contract";
import { requireApiToken } from "@/lib/api-tokens";
import { apiSurveyResults, apiCreateSurvey } from "@/lib/host-api";
import { apiWriteRequest } from "@/lib/api-transport";
import { restCall } from "@/lib/mcp-call-log";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const ROUTE = "/api/v1/rooms/{code}/surveys";
export function GET(request: Request, context: { params: Promise<{ code: string }> }) {
  return restCall(request, ROUTE, "get_survey_results", async log => {
    try {
      const principal = await requireApiToken(request, log.seen);
      if (new URL(request.url).search) throw new ApiError(400, "invalid_request", "This endpoint accepts no query parameters.");
      return apiJson(await apiSurveyResults(principal, (await context.params).code));
    } catch (error) { return apiFailure(error); }
  });
}

export function POST(request: Request, context: { params: Promise<{ code: string }> }) {
  return restCall(request, ROUTE, "create_survey", async log => {
    try { const { principal, input } = await apiWriteRequest(request, log.seen); return apiJson(await apiCreateSurvey(principal, (await context.params).code, input)); }
    catch (error) { return apiFailure(error); }
  });
}
export const PUT = (request: Request) => restCall(request, ROUTE, null, () => apiMethodNotAllowed("GET, HEAD, POST"));
export { PUT as PATCH, PUT as DELETE, PUT as OPTIONS };
