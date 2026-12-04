import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { JOB_STALE_AFTER_MINUTES, zoomExpiryHealth } from "@/lib/job-health";

/* The scheduled cleanup's witness (`uptime-monitoring` and `supabase-production`,
   v1.6.0; owner list C7 of the `2026-11-07` adoption pass). `askone-zoom-expiry`
   is a `pg_cron` job inside the database: it deletes closed anonymous rooms seven
   days after they close, which `/privacy` promises, and nothing outside the
   database noticed when it stopped. Each successful run records its 15-minute
   slot in `job_runs` (`run_zoom_expiry`, in the same transaction as the work, so
   a failed run leaves no row). This route answers 503 once the newest slot is
   older than `JOB_STALE_AFTER_MINUTES` (60), so a monitor that watches it
   alerts on a stopped job.

   A separate route, not a field of `/health`: the public status page watches
   `/health`, and a stalled cleanup is not the site being down. It reports one
   timestamp and its age, never a row. */

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const { data, error } = await db().from("job_runs").select("slot")
      .eq("job", "zoom-expiry").order("slot", { ascending: false }).limit(1).maybeSingle();
    if (error) throw error;
    const health = zoomExpiryHealth(data?.slot ?? null, Date.now());
    return NextResponse.json(health.body, { status: health.ok ? 200 : 503 });
  } catch {
    return NextResponse.json({ status: "degraded", database: "unreachable" }, { status: 503 });
  }
}
