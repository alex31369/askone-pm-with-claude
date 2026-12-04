import { chatgptMcpPost, chatgptMcpUnsupported } from "@/lib/chatgpt-plugin";

// ChatGPT plugin prototype: stateless Streamable HTTP, POST only, tool calls from
// ChatGPT's published ranges only, off unless CHATGPT_PLUGIN_ENABLED=1.
export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const POST = chatgptMcpPost;
export const GET = chatgptMcpUnsupported;
export const DELETE = chatgptMcpUnsupported;
export const PUT = chatgptMcpUnsupported;
export const PATCH = chatgptMcpUnsupported;
export const OPTIONS = chatgptMcpUnsupported;
