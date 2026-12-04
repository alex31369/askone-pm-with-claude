import "server-only";
import { BlockList, isIP } from "node:net";
import { z } from "zod";

/* Only ChatGPT may call the plugin's tools. OpenAI publishes the ranges its
   connectors and plugins call from (https://developers.openai.com/api/docs/guides/ip-addresses)
   and says to fetch them regularly. A tool call from anywhere else is refused,
   so the `openai/subject` it carries is OpenAI's statement, not a caller's
   claim; discovery answers anyone (`src/lib/chatgpt-plugin.ts`). Fails closed:
   with no list loaded, no address is in range.
   (ChatGPT also presents an OpenAI-managed client certificate, which Netlify
   cannot check for us; the ranges are the check this stack can make.) */

export const CHATGPT_RANGES_URL = "https://openai.com/chatgpt-connectors.json";
const REFRESH_MS = 60 * 60 * 1000;

const rangesSchema = z.object({
  prefixes: z.array(z.object({ ipv4Prefix: z.string().optional(), ipv6Prefix: z.string().optional() })).min(1).max(10_000),
});

let cached: { list: BlockList; at: number } | null = null;

/** Builds a matcher from the published JSON. Exported for tests. */
export function chatGptRanges(json: unknown): BlockList {
  const list = new BlockList();
  for (const prefix of rangesSchema.parse(json).prefixes) {
    const value = prefix.ipv4Prefix ?? prefix.ipv6Prefix;
    if (!value) continue;
    const [address, bits] = value.split("/");
    const family = isIP(address);
    const length = Number(bits);
    if (!family || !Number.isInteger(length)) continue;
    list.addSubnet(address, length, family === 4 ? "ipv4" : "ipv6");
  }
  return list;
}

export async function isChatGptAddress(address: string, now = Date.now(), fetcher: typeof fetch = fetch): Promise<boolean> {
  const family = isIP(address);
  if (!family) return false;
  if (!cached || now - cached.at > REFRESH_MS) {
    try {
      const response = await fetcher(CHATGPT_RANGES_URL, { cache: "no-store" });
      if (!response.ok) throw new Error(`ranges ${response.status}`);
      cached = { list: chatGptRanges(await response.json()), at: now };
    } catch {
      // Keep a previous list through a failed refresh; with none, refuse.
      if (!cached) return false;
    }
  }
  return cached.list.check(address, family === 4 ? "ipv4" : "ipv6");
}

/** Tests only. */
export function resetChatGptRanges(): void { cached = null; }
