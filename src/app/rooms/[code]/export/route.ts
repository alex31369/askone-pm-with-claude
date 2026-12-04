import { hasPermission } from "@/lib/authz";
import { currentCaller } from "@/lib/session";
import { resolveRoom } from "@/lib/rooms";
import { db } from "@/lib/db";
import { rateLimit } from "@/lib/rate-limit";
import { CSV_HEADER, csvRow } from "@/lib/export";
import { roomExportFile } from "@/lib/export-name";
export const dynamic = "force-dynamic";

export async function GET(_request: Request, { params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  if (!/^[A-Za-z0-9]{6}$/.test(code)) return new Response("Not found", { status: 404 });
  const resolved = await resolveRoom(code);
  const caller = await currentCaller();
  if (!resolved || !hasPermission(resolved.workspace, caller, "room:manage")) return new Response("Not found", { status: 404 });
  const limited = await rateLimit(resolved.workspace.id, caller!.userId, "export", 10);
  if (limited) return new Response(limited.error, { status: 429, headers: { "Retry-After": String(limited.retryAfter) } });
  const encoder = new TextEncoder();
  let after: string | null = null;
  let started = false;
  const body = new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        if (!started) { controller.enqueue(encoder.encode("\uFEFF" + CSV_HEADER)); started = true; }
        let query = db().from("questions")
          .select("id,body,answer_body,answered_at,status,vote_count,pinned,created_at,participants!questions_participant_id_fkey(display_name)")
          .eq("room_id", resolved.room.id).in("status", ["pending", "approved", "answered"]).order("id").limit(250);
        if (after) query = query.gt("id", after);
        const { data, error } = await query;
        if (error) throw error;
        for (const q of data ?? []) controller.enqueue(encoder.encode(csvRow({ ...q, display_name: q.participants?.display_name ?? null })));
        if (!data || data.length < 250) controller.close();
        else after = data[data.length - 1].id;
      } catch { controller.error(new Error("Export could not be completed. Please retry.")); }
    },
  });
  return new Response(body, { headers: {
    "Content-Type": "text/csv; charset=utf-8",
    "Content-Disposition": roomExportFile(resolved.room).contentDisposition,
    "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff",
  } });
}
