/** Where a host installs AskOne outside the browser: the two meeting apps'
 *  marketplace listings, both live since `2026-10-06`, and the ChatGPT plugin's
 *  directory page, published by `2026-11-09` (owner). One object, because
 *  askone.org links them from several places — the landing, the docs index and
 *  each integration's guide — and `tests/unit/marketplace-links.test.ts` pins
 *  the exact addresses, so a listing that moves fails a test instead of leaving
 *  dead links. The vendors' plain links: no badge image is used, so no CSP
 *  source is added for one. */
export const MARKETPLACE_LISTINGS = {
  zoom: {
    marketplace: "Zoom App Marketplace",
    url: "https://marketplace.zoom.us/apps/TOnSQOElR1GxRR5EBNrOOw",
  },
  meet: {
    marketplace: "Google Workspace Marketplace",
    url: "https://workspace.google.com/marketplace/app/askone/442217458175",
  },
  /** A published plugin is found by this direct link or by searching its exact
   *  name; OpenAI chooses what its directory's main pages feature. The id is
   *  the plugin's in the developer portal. */
  chatgpt: {
    marketplace: "ChatGPT plugin directory",
    url: "https://chatgpt.com/plugins/plugin_asdk_app_6adb84711a4081919a0fdcb8bc84a4a8",
  },
} as const;

/** The MCP directories that list AskOne's hosted MCP server, linked from the
 *  MCP guide's "Source and listings" (owner, `2026-10-09`). Vendor addresses,
 *  so `tests/unit/marketplace-links.test.ts` pins them as literals too: a
 *  listing that moves fails a test instead of leaving a dead link. */
export const MCP_DIRECTORY_LISTINGS = [
  { directory: "Smithery", url: "https://smithery.ai/servers/phuryn/askone" },
  { directory: "Glama", url: "https://glama.ai/mcp/servers/phuryn/askone" },
  { directory: "mcp.so", url: "https://mcp.so/servers/askone-live-q-a-and-polls" },
] as const;
