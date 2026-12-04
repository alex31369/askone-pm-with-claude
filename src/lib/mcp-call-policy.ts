/** How long the MCP and API usage log (`mcp_calls`) keeps a row: a full year
 *  plus the month being compared, so any month can be set against the same
 *  month a year earlier, and nothing older. `/privacy` states it from here and
 *  `tests/unit/mcp-call-retention.test.ts` holds it equal to the interval in
 *  `run_zoom_expiry`, the 15-minute job that enforces it. */
export const MCP_CALL_RETENTION_MONTHS = 13;
