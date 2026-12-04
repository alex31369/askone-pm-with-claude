import { readdirSync, readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { MCP_CALL_RETENTION_MONTHS } from "@/lib/mcp-call-policy";
import PrivacyPage from "@/app/privacy/page";

// The usage log's retention is one number in three places: the constant the
// privacy page prints, the interval the scheduled SQL deletes by, and the
// rule that the job enforcing it is the existing one. Pinned as agreement,
// not as prose.
const migrations = new URL("../../supabase/migrations/", import.meta.url);
const files = readdirSync(migrations).filter(name => name.endsWith(".sql")).sort();
const read = (name: string) => readFileSync(new URL(name, migrations), "utf8");

/** The newest `create or replace function public.run_zoom_expiry` body: the one
 *  the database runs after every migration has applied. */
function latestExpiryBody() {
  for (const name of [...files].reverse()) {
    const match = read(name).match(/create or replace function public\.run_zoom_expiry\(\)[\s\S]*?end; \$\$;/);
    if (match) return { name, body: match[0] };
  }
  throw new Error("run_zoom_expiry is defined by no migration");
}

describe("the MCP and API usage log's retention", () => {
  it("is deleted by the scheduled expiry at the interval the privacy page states", () => {
    const { body } = latestExpiryBody();
    const interval = body.match(/delete from public\.mcp_calls[\s\S]*?called_at < v_now - interval '(\d+) months'/);
    expect(interval, "the newest run_zoom_expiry still deletes old usage-log rows").not.toBeNull();
    expect(Number(interval![1])).toBe(MCP_CALL_RETENTION_MONTHS);
    // Bounded, so one run cannot hold the lifecycle lock Zoom starts share.
    expect(body).toMatch(/order by c\.called_at limit \d+/);
  });

  it("schedules nothing new: the existing askone-zoom-expiry job runs it", () => {
    const sql = read(files.find(name => name.endsWith("_mcp_calls.sql"))!);
    expect(sql).not.toMatch(/cron\.schedule/i);
    expect(sql).toMatch(/create or replace function public\.run_zoom_expiry\(\)/);
  });

  it("is what /privacy says, in the paragraph that describes the log and in the retention list", () => {
    const html = renderToStaticMarkup(createElement(PrivacyPage));
    const paragraph = html.match(/<p data-usage-log="api-mcp">([\s\S]*?)<\/p>/)?.[1] ?? "";
    expect(paragraph).toContain(`${MCP_CALL_RETENTION_MONTHS} months old`);
    expect(html).toContain(`API and MCP usage log</strong> lines are kept for ${MCP_CALL_RETENTION_MONTHS} months`);
    // The claims the log's design rests on, read from the published sentence.
    expect(paragraph).toContain("Clerk user and organization IDs");
    expect(paragraph).toMatch(/no tool arguments, room\s+content, questions, IP addresses or tokens/);
  });
});
