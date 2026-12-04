import { describe, expect, it } from "vitest";
import { isSameOrigin } from "@/lib/origin";

/* The Origin check on every mutation. What this pins: the
   default is refusal. */

describe("the origin check", () => {
  it("allows a request from the host it was served on", () => {
    expect(isSameOrigin("https://one.com", "one.com")).toBe(true);
    expect(isSameOrigin("http://localhost:3000", "localhost:3000")).toBe(true);
  });

  it("refuses another site, a lookalike, and a missing header when no fetch metadata arrives", () => {
    expect(isSameOrigin("https://evil.example", "one.com")).toBe(false);
    expect(isSameOrigin("https://one.com.evil.example", "one.com")).toBe(false);
    expect(isSameOrigin("https://one.com:8443", "one.com")).toBe(false);
    expect(isSameOrigin(null, "one.com")).toBe(false);
    expect(isSameOrigin("https://one.com", null)).toBe(false);
    expect(isSameOrigin("not a url", "one.com")).toBe(false);
  });

  /* The header sets a real browser sends (`saas-authorization` skill,
     threat-model.md § The origin check). A form post from an `/embed` page,
     served with `Referrer-Policy: no-referrer`, carries `Origin: null` and
     `Sec-Fetch-Site: same-origin`: the 2026-10-03 outage refused exactly that. */
  it("lets fetch metadata decide whenever the browser sends it", () => {
    expect(isSameOrigin("null", "one.com", "same-origin")).toBe(true);
    expect(isSameOrigin(null, "one.com", "same-origin")).toBe(true);
    expect(isSameOrigin("null", "one.com", "cross-site")).toBe(false);
    expect(isSameOrigin("https://one.com", "one.com", "cross-site")).toBe(false);
    for (const site of ["same-site", "none", ""]) expect(isSameOrigin("https://one.com", "one.com", site)).toBe(false);
  });
});
