import { mcpPost, mcpProbe, mcpUnsupported } from "@/lib/mcp-server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const POST = mcpPost;
export const GET = mcpProbe;
export const OPTIONS = mcpProbe;
// This stateless server offers no session deletion or additional tool methods.
export const DELETE = mcpUnsupported;
export const PUT = mcpUnsupported;
export const PATCH = mcpUnsupported;
