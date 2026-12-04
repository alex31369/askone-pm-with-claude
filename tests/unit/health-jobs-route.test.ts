import { beforeEach, describe, expect, it, vi } from "vitest";
const mock = vi.hoisted(() => ({ result: vi.fn(), db: vi.fn(), from: vi.fn() }));
vi.mock("@/lib/db", () => ({ db: mock.db }));
import { GET } from "@/app/health/jobs/route";
import { JOB_STALE_AFTER_MINUTES, zoomExpiryHealth } from "@/lib/job-health";

/* The witness a monitor reads for the in-database cleanup job (v1.6.0's
   `uptime-monitoring`: "/health reports the newest successful run's age and the
   monitor asserts it"). A refactor that answered 200 for a stale or missing run
   would leave the monitor blind to exactly what it exists to see. */

const chain = () => {
  const query = { select: () => query, eq: () => query, order: () => query, limit: () => query, maybeSingle: mock.result };
  return query;
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.useRealTimers();
  mock.from.mockImplementation(chain);
  mock.db.mockReturnValue({ from: mock.from });
});

describe("/health/jobs", () => {
  it("answers 200 with the run's time and age when the newest run is recent, reading only zoom-expiry's slot", async () => {
    vi.useFakeTimers({ now: Date.parse("2026-11-07T12:20:00Z") });
    mock.result.mockResolvedValue({ data: { slot: "2026-11-07T12:15:00+00:00" }, error: null });
    const response = await GET();
    expect(mock.from).toHaveBeenCalledWith("job_runs");
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ status: "ok", zoomExpiry: { lastRun: "2026-11-07T12:15:00.000Z", ageMinutes: 5 } });
  });

  it("answers 503 when the newest run is older than the limit, or there is none", async () => {
    vi.useFakeTimers({ now: Date.parse("2026-11-07T12:20:00Z") });
    mock.result.mockResolvedValue({ data: { slot: "2026-11-07T11:15:00+00:00" }, error: null });
    let response = await GET();
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ status: "stale", zoomExpiry: { lastRun: "2026-11-07T11:15:00.000Z", ageMinutes: 65 } });

    mock.result.mockResolvedValue({ data: null, error: null });
    response = await GET();
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ status: "stale", zoomExpiry: { lastRun: null, ageMinutes: null } });
  });

  it("answers 503 when the database errors or the client throws, and never a row", async () => {
    mock.result.mockResolvedValue({ data: null, error: { message: "permission denied" } });
    let response = await GET();
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ status: "degraded", database: "unreachable" });

    mock.db.mockImplementation(() => { throw new Error("SUPABASE_URL missing"); });
    response = await GET();
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ status: "degraded", database: "unreachable" });
  });

  it("puts the limit exactly at four missed 15-minute slots", () => {
    const slot = "2026-11-07T12:00:00Z";
    const at = (minutes: number) => Date.parse(slot) + minutes * 60_000;
    expect(JOB_STALE_AFTER_MINUTES).toBe(60);
    expect(zoomExpiryHealth(slot, at(60)).ok).toBe(true);
    expect(zoomExpiryHealth(slot, at(61)).ok).toBe(false);
    expect(zoomExpiryHealth("not a time", at(0)).ok).toBe(false);
  });
});
