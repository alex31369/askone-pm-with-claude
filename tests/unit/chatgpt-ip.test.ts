import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { chatGptRanges, isChatGptAddress as realIsChatGpt, resetChatGptRanges } from "@/lib/chatgpt-ip";

describe("ChatGPT's published ranges", () => {
  it("matches addresses inside the prefixes and nothing else", () => {
    const list = chatGptRanges({ creationTime: "x", prefixes: [{ ipv4Prefix: "104.210.139.192/28" }, { ipv6Prefix: "2603:1030::/32" }] });
    expect(list.check("104.210.139.200", "ipv4")).toBe(true);
    expect(list.check("104.210.139.208", "ipv4")).toBe(false);
    expect(list.check("2603:1030::1", "ipv6")).toBe(true);
  });
  it("fails closed with no list, and keeps the previous list through a failed refresh", async () => {
    resetChatGptRanges();
    const down = (async () => { throw new Error("offline"); }) as unknown as typeof fetch;
    expect(await realIsChatGpt("104.210.139.200", 0, down)).toBe(false);
    const up = (async () => new Response(JSON.stringify({ prefixes: [{ ipv4Prefix: "104.210.139.192/28" }] }))) as unknown as typeof fetch;
    expect(await realIsChatGpt("104.210.139.200", 0, up)).toBe(true);
    expect(await realIsChatGpt("104.210.139.200", 2 * 60 * 60 * 1000, down)).toBe(true);
    expect(await realIsChatGpt("8.8.8.8", 2 * 60 * 60 * 1000, down)).toBe(false);
  });
});
