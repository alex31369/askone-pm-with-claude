import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import PrivacyPage from "@/app/privacy/page";
import TermsPage from "@/app/terms/page";
import ZoomDocsPage from "@/app/docs/zoom/page";
import MeetDocsPage from "@/app/docs/meet/page";
import SlidesDocsPage from "@/app/docs/slides/page";
import {
  ZOOM_CLOSED_RETENTION_SECONDS, ZOOM_EXPIRY_INTERVAL_MINUTES, ZOOM_OPEN_MAX_SECONDS,
} from "@/lib/zoom-policy";

const sql = readFileSync(new URL("../../supabase/migrations/20261003120001_anonymous_room_48_hours.sql", import.meta.url), "utf8");
const pages = [PrivacyPage, TermsPage, ZoomDocsPage, MeetDocsPage, SlidesDocsPage];
const statements = pages.map(page => {
  const html = renderToStaticMarkup(createElement(page));
  const matches = [...html.matchAll(/<p data-retention="anonymous-zoom">([\s\S]*?)<\/p>/g)];
  return matches.map(match => match[1].replace(/\s+/g, " "));
});

describe("the published anonymous Zoom retention agreement", () => {
  it("publishes one identical promise in privacy, terms and the Zoom, Meet and Slides guides", () => {
    // Compare the actual statements to each other, not to a snapshot of prose.
    // Each page must publish it exactly once; a dropped call site cannot pass.
    expect(statements).toHaveLength(5);
    for (const statement of statements) expect(statement).toHaveLength(1);
    for (const statement of statements.slice(1)) expect(statement).toEqual(statements[0]);
  });

  it("publishes the durations enforced by the applied SQL and its schedule", () => {
    const openHours = Number(sql.match(/v_open_max interval := interval '(\d+) hours'/)?.[1]);
    // The function the expiry job and Close both use states the same number.
    expect(sql).toContain(`r.opened_at + interval '${openHours} hours'`);
    const closedDays = Number(sql.match(/v_closed_retention interval := interval '(\d+) days'/)?.[1]);
    // The job itself is scheduled in the first L1 migration, unchanged since.
    const schedule = readFileSync(new URL("../../supabase/migrations/20261001120000_anonymous_zoom_rooms.sql", import.meta.url), "utf8");
    const cleanupMinutes = Number(schedule.match(/cron\.schedule\('askone-zoom-expiry','\*\/(\d+) /)?.[1]);
    expect(openHours * 3600).toBe(ZOOM_OPEN_MAX_SECONDS);
    expect(closedDays * 86400).toBe(ZOOM_CLOSED_RETENTION_SECONDS);
    expect(cleanupMinutes).toBe(ZOOM_EXPIRY_INTERVAL_MINUTES);
    for (const [statement] of statements) {
      const published = [...statement.matchAll(/<strong>(\d+) (hours|days|minutes)\b/g)]
        .map(match => [Number(match[1]), match[2]]);
      expect(published).toEqual([[openHours, "hours"], [closedDays, "days"], [cleanupMinutes, "minutes"]]);
    }
    // Deletion after uninstall has no webhook: closure + retention + cleanup
    // must fit under the owner's ten-day ceiling, including a scheduling slot.
    expect(openHours * 3600 + closedDays * 86400 + cleanupMinutes * 60).toBeLessThan(10 * 86400);
  });
});
