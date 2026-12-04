import { db } from "@/lib/db";
import { z } from "zod";

export const dynamic = "force-dynamic";
export async function GET(_request: Request, { params }: { params: Promise<{ key: string }> }) {
  const parsed = z.uuid().safeParse((await params).key);
  if (!parsed.success) return new Response(null, { status: 404 });
  const { data, error } = await db().from("workspace_logos").select("bytes,content_type").eq("key", parsed.data).maybeSingle();
  if (error) throw error;
  if (!data) return new Response(null, { status: 404 });
  const bytes = Buffer.from(data.bytes.slice(2), "hex");
  return new Response(bytes, { headers: {
    "Content-Type": data.content_type,
    "Cache-Control": "public, max-age=31536000, immutable",
    "X-Content-Type-Options": "nosniff",
  } });
}
