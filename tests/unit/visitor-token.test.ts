import { describe, expect, it } from "vitest";
import {
  hashVisitorSecret,
  mintVisitorSecret,
  readVisitorToken,
  signVisitorToken,
} from "@/lib/visitor-token";

/* The anonymous token. What this pins: a forged or edited
   cookie never becomes a visitor, and the plaintext never becomes the row. */

const KEY = "a".repeat(48);

describe("the visitor cookie", () => {
  it("round-trips the secret it was minted with", () => {
    const secret = mintVisitorSecret();
    expect(readVisitorToken(signVisitorToken(secret, KEY), KEY)).toBe(secret);
  });

  it("mints a different secret every time", () => {
    const seen = new Set(Array.from({ length: 50 }, () => mintVisitorSecret()));
    expect(seen.size).toBe(50);
  });

  it("refuses a cookie signed with another key", () => {
    const token = signVisitorToken(mintVisitorSecret(), KEY);
    expect(readVisitorToken(token, "b".repeat(48))).toBeNull();
  });

  it("refuses a cookie whose secret was edited", () => {
    const secret = mintVisitorSecret();
    const token = signVisitorToken(secret, KEY);
    const mac = token.slice(token.lastIndexOf(".") + 1);
    expect(readVisitorToken(`${secret}x.${mac}`, KEY)).toBeNull();
  });

  it("refuses a cookie whose signature was edited, and one with none", () => {
    const secret = mintVisitorSecret();
    expect(readVisitorToken(`${secret}.not-a-signature`, KEY)).toBeNull();
    expect(readVisitorToken(secret, KEY)).toBeNull();
    expect(readVisitorToken(`${secret}.`, KEY)).toBeNull();
    expect(readVisitorToken("", KEY)).toBeNull();
    expect(readVisitorToken(undefined, KEY)).toBeNull();
  });

  it("stores a hash, never the token", () => {
    const secret = mintVisitorSecret();
    const hash = hashVisitorSecret(secret);
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(hash).not.toContain(secret);
    expect(hashVisitorSecret(secret)).toBe(hash);
    expect(hashVisitorSecret(mintVisitorSecret())).not.toBe(hash);
  });
});
