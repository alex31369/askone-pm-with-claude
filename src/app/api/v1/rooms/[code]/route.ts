import { apiFailure, apiJson, apiReadOnlyMethod } from "@/lib/api-contract";
import { requireApiToken } from "@/lib/api-tokens";
import { apiRoomQa } from "@/lib/host-api";
import { restCall } from "@/lib/mcp-call-log";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const ROUTE = "/api/v1/rooms/{code}";
export function GET(request: Request, context: { params: Promise<{ code: string }> }) {
  return restCall(request, ROUTE, "get_room_qa", async log => {
    try { return apiJson(await apiRoomQa(await requireApiToken(request, log.seen), (await context.params).code,
      Object.fromEntries(new URL(request.url).searchParams))); }
    catch (error) { return apiFailure(error); }
  });
}

export const POST = (request: Request) => restCall(request, ROUTE, null, () => apiReadOnlyMethod());
export { POST as PUT, POST as PATCH, POST as DELETE, POST as OPTIONS };
