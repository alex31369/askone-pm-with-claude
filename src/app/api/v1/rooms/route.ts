import { apiFailure, apiJson, apiMethodNotAllowed } from "@/lib/api-contract";
import { requireApiToken } from "@/lib/api-tokens";
import { apiRooms, apiCreateRoom } from "@/lib/host-api";
import { apiWriteRequest } from "@/lib/api-transport";
import { restCall } from "@/lib/mcp-call-log";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const ROUTE = "/api/v1/rooms";
export function GET(request: Request) {
  return restCall(request, ROUTE, "list_rooms", async log => {
    try { return apiJson(await apiRooms(await requireApiToken(request, log.seen), Object.fromEntries(new URL(request.url).searchParams))); }
    catch (error) { return apiFailure(error); }
  });
}

export function POST(request: Request) {
  return restCall(request, ROUTE, "create_room", async log => {
    try { const { principal, input } = await apiWriteRequest(request, log.seen); return apiJson(await apiCreateRoom(principal, input)); }
    catch (error) { return apiFailure(error); }
  });
}
export const PUT = (request: Request) => restCall(request, ROUTE, null, () => apiMethodNotAllowed("GET, HEAD, POST"));
export { PUT as PATCH, PUT as DELETE, PUT as OPTIONS };
