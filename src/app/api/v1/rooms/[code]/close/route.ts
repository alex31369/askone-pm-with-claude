import { z } from "zod";
import { apiFailure, apiJson, apiMethodNotAllowed } from "@/lib/api-contract";
import { apiWriteRequest } from "@/lib/api-transport";
import { apiCloseRoom } from "@/lib/host-api";
import { restCall } from "@/lib/mcp-call-log";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const ROUTE = "/api/v1/rooms/{code}/close";
export function POST(request: Request, context: { params: Promise<{ code: string }> }) {
  return restCall(request, ROUTE, "close_room", async log => {
    try {
      const { principal, input } = await apiWriteRequest(request, log.seen);
      z.object({}).strict().parse(input);
      return apiJson(await apiCloseRoom(principal, (await context.params).code));
    } catch (error) { return apiFailure(error); }
  });
}
export const GET = (request: Request) => restCall(request, ROUTE, null, () => apiMethodNotAllowed("POST"));
export { GET as HEAD, GET as PUT, GET as PATCH, GET as DELETE, GET as OPTIONS };
