import { apiFailure, apiJson, apiMethodNotAllowed } from "@/lib/api-contract";
import { apiWriteRequest } from "@/lib/api-transport";
import { apiOpenRoom } from "@/lib/host-api";
import { restCall } from "@/lib/mcp-call-log";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const ROUTE = "/api/v1/rooms/{code}/open";
export function POST(request: Request, context: { params: Promise<{ code: string }> }) {
  return restCall(request, ROUTE, "open_room", async log => {
    try {
      const { principal, input } = await apiWriteRequest(request, log.seen);
      const { code } = await context.params;
      return apiJson(await apiOpenRoom(principal, code, input));
    } catch (error) { return apiFailure(error); }
  });
}
export const GET = (request: Request) => restCall(request, ROUTE, null, () => apiMethodNotAllowed("POST"));
export { GET as HEAD, GET as PUT, GET as PATCH, GET as DELETE, GET as OPTIONS };
