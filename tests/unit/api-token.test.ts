import { randomUUID } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
const compare = vi.hoisted(() => vi.fn());
vi.mock("node:crypto", async original => {
  const crypto = await original<typeof import("node:crypto")>();
  compare.mockImplementation(crypto.timingSafeEqual);
  return { ...crypto, timingSafeEqual: compare };
});
import { apiTokenHash, matchesApiToken, newApiToken, parseApiToken } from "@/lib/api-token-crypto";
import { mintTokenInput } from "@/lib/api-contract";

describe("workspace API credentials", () => {
  const pepper = "unit-pepper-".repeat(4), workspace = randomUUID();
  it("mints random kids/secrets and binds the digest to workspace and pepper", () => {
    const first = newApiToken(workspace, pepper), second = newApiToken(workspace, pepper);
    const token = parseApiToken(`Bearer ${first.plaintext}`)!;
    expect(token.kid).toBe(first.kid);
    expect(first.plaintext).not.toBe(second.plaintext);
    expect(first.hash).toHaveLength(64);
    expect(first.hash).toBe(apiTokenHash(workspace, token.secret, pepper));
    expect(matchesApiToken(workspace, token.secret, first.hash, pepper)).toBe(true);
    expect(matchesApiToken(randomUUID(), token.secret, first.hash, pepper)).toBe(false);
    expect(matchesApiToken(workspace, token.secret, first.hash, "other-pepper")).toBe(false);
  });
  it("uses the constant-time primitive with 32-byte digests for a wrong secret and malformed hash", () => {
    const token = newApiToken(workspace, pepper);
    compare.mockClear();
    expect(matchesApiToken(workspace, "wrong-secret", token.hash, pepper)).toBe(false);
    expect(matchesApiToken(workspace, "wrong-secret", "malformed", pepper)).toBe(false);
    expect(compare).toHaveBeenCalledTimes(2);
    for (const args of compare.mock.calls) expect(args.map((value: Buffer) => value.length)).toEqual([32, 32]);
  });
  it.each([null, "", "ask_kid.secret", "Bearer ask_kid.secret", "Basic test", "Bearer ask_" + "x".repeat(2000)])("rejects malformed authorization %s", value => {
    expect(parseApiToken(value)).toBeNull();
  });
  it("refuses unknown/duplicate/empty scopes and invalid names at mint", () => {
    const input = { id: randomUUID(), name: "FAQ assistant", scopes: ["rooms:read", "rooms:write"] };
    expect(mintTokenInput.parse(input)).toEqual(input);
    expect(mintTokenInput.parse({ id: input.id, name: input.name }).scopes).toEqual(input.scopes);
    for (const scopes of [[], ["rooms:write"], ["rooms:read"], ["rooms:read", "rooms:read"], ["rooms:read", "unknown"]]) {
      expect(mintTokenInput.safeParse({ ...input, scopes }).success).toBe(false);
    }
    for (const name of ["", " ", "x".repeat(81), "name\nwith control"]) expect(mintTokenInput.safeParse({ ...input, name }).success).toBe(false);
    // Names are plain text, not HTML stripped into a different name.
    expect(mintTokenInput.parse({ ...input, name: "<b>FAQ</b>" }).name).toBe("<b>FAQ</b>");
  });
});
