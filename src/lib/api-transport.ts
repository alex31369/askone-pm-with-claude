import "server-only";
import { ApiError } from "./api-contract";
import { env } from "./env";
import { requireApiToken, requireApiWrite } from "./api-tokens";
import type { SeenCaller } from "./mcp-call-log";

export function assertApiOrigin(request: Request) {
  const origin = request.headers.get("origin");
  if (origin !== null && origin !== new URL(env().APP_URL).origin) {
    throw new ApiError(403, "invalid_origin", "Origin is not allowed.");
  }
}

export async function boundedJson(request: Request) {
  const reader = request.body?.getReader();
  if (!reader) throw new SyntaxError();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;
      size += chunk.value.byteLength;
      if (size > 16_384) { await reader.cancel(); throw new ApiError(413, "body_too_large", "Request body exceeds 16 KB."); }
      chunks.push(chunk.value);
    }
  } finally { reader.releaseLock(); }
  return JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown;
}

export async function apiWriteRequest(request: Request, seen?: SeenCaller) {
  assertApiOrigin(request);
  const principal = await requireApiToken(request, seen);
  requireApiWrite(principal);
  if (new URL(request.url).search) throw new ApiError(400, "invalid_request", "This endpoint accepts no query parameters.");
  if (request.headers.get("content-type")?.split(";")[0].trim() !== "application/json") {
    throw new ApiError(415, "unsupported_media_type", "Use application/json.");
  }
  try { return { principal, input: await boundedJson(request) }; }
  catch (error) {
    if (error instanceof SyntaxError) throw new ApiError(400, "invalid_request", "Use a valid JSON body.");
    throw error;
  }
}
