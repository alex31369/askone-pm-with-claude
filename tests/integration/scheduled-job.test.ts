import { describe, expect, it } from "vitest";
import { JOB_STALE_AFTER_MINUTES } from "@/lib/job-health";
import { REASON_TO_SKIP, SERVER } from "./support/project";

/* Real: the development database's `pg_cron` job `askone-zoom-expiry`
   (`20261001120000`, `*\/15 * * * *`, `select public.run_zoom_expiry()`).
   v1.6.0's `supabase-production` asks the catalog suite to assert the job by
   name, schedule and command. The catalog here is read through PostgREST as
   `service_role`, which cannot see `cron.job` (pg_cron shows a role only its
   own jobs, and the `cron` schema is not exposed), so this asserts the job's own
   record instead: only `run_zoom_expiry` writes a `zoom-expiry` slot, in the
   transaction that does the work, and only the 15-minute schedule keeps the
   newest one recent. A job unscheduled, renamed, failing or stopped turns this
   red within the hour. It is the same reading `/health/jobs` gives a monitor. */

describe.skipIf(!!REASON_TO_SKIP)("the scheduled cleanup on development Postgres", () => {
  it(`ran within the last ${JOB_STALE_AFTER_MINUTES} minutes, on a 15-minute slot`, async () => {
    const { data, error } = await SERVER.from("job_runs").select("slot")
      .eq("job", "zoom-expiry").order("slot", { ascending: false }).limit(4);
    expect(error).toBeNull();
    expect(data?.length, "askone-zoom-expiry has recorded no run").toBeGreaterThan(0);
    const slots = data!.map(row => Date.parse(row.slot));
    const ageMinutes = (Date.now() - slots[0]) / 60_000;
    expect(ageMinutes, `newest zoom-expiry slot ${data![0].slot}`).toBeLessThanOrEqual(JOB_STALE_AFTER_MINUTES);
    for (const slot of slots) {
      const at = new Date(slot);
      expect(at.getUTCSeconds() === 0 && at.getUTCMilliseconds() === 0 && at.getUTCMinutes() % 15 === 0, `slot ${at.toISOString()}`).toBe(true);
    }
  });
});
