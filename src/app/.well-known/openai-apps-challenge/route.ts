import { env } from "@/lib/env";

/* OpenAI's domain verification for the ChatGPT plugin listing: the plugin
   dashboard issues a token, and its review fetches it here as plain text
   from the MCP server's host. The token proves control of the domain and
   nothing else, so it is configuration rather than a secret. Without one the
   path answers 404, like any other unknown path. */

export const dynamic = "force-dynamic";

export function GET() {
  const token = env().OPENAI_APPS_CHALLENGE;
  if (!token) return new Response("Not found", { status: 404, headers: { "content-type": "text/plain; charset=utf-8" } });
  return new Response(token, { headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" } });
}
