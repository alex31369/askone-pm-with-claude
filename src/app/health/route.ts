import { NextResponse } from "next/server";
import { db } from "@/lib/db";

/* The health check an uptime monitor watches (Better Stack, once connected —
   the stack decision): does this instance have its configuration, and can it
   reach the database? It reports a count, never a row, and is the one route
   `proxy.ts` leaves public. */

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const { error } = await db().from("rooms").select("id", { count: "exact", head: true });
    if (error) throw error;
    return NextResponse.json({ status: "ok", database: "ok" });
  } catch {
    return NextResponse.json({ status: "degraded", database: "unreachable" }, { status: 503 });
  }
}
