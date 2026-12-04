import { describe, expect, it } from "vitest";
import { acceptsOfferedCode, embedPickerPath, embedRoomCode, embedStartPath, embedVendor, embedPickerHref } from "@/lib/embed";

describe("the picker and an announced room", () => {
  it("follows the call's room only when nobody has chosen one and nobody asked to", () => {
    expect(acceptsOfferedCode("")).toBe(true);
    expect(acceptsOfferedCode("?meet_sdk=abc")).toBe(true);
    // A participant already in a room is never moved by another instance's reply.
    expect(acceptsOfferedCode("?code=ABC123")).toBe(false);
    // A host who clicked Change room keeps the picker, whoever is presenting.
    expect(acceptsOfferedCode("?choose=1")).toBe(false);
    expect(acceptsOfferedCode("?choose=1&meet_sdk=abc")).toBe(false);
  });
});

describe("a `?code=` that is not a room code", () => {
  // Zoom hangs its OAuth authorization code on the Home URL, which is
  // `/embed/zoom`, so this is what a freshly installed app arrives carrying.
  const OAUTH = "cWyZEJoP4IA5B_PIZtXR4WbuNklAqfKlw";

  it.each(embedVendor.options)("never returns a bare picker path for %s, whatever the query input", vendor => {
    // Cross every input shape and the branches for choose / meet_sdk. This
    // pins our URL builder, without simulating a platform's redirect policy.
    const values: Array<string | string[] | undefined> = [
      undefined, "", "0", "1", "ABC123", OAUTH, [], ["1"], ["abc", "def"],
    ];
    for (const code of values) for (const choose of values) for (const meet_sdk of values) {
      const path = embedPickerPath(vendor, { code, choose, meet_sdk, picker: OAUTH, state: OAUTH });
      const url = new URL(path, "https://x");
      expect(url.pathname).toBe(`/embed/${vendor}`);
      expect(url.searchParams.size, `picker target must carry its own query: ${path}`).toBeGreaterThan(0);
      expect(url.searchParams.has("code")).toBe(false);
      expect(url.searchParams.has("state")).toBe(false);
      expect(url.searchParams.get("picker")).not.toBe(OAUTH);
      expect(url.searchParams.get("choose")).toBe(choose === "1" ? "1" : null);
      expect(url.searchParams.get("meet_sdk")).toBe(typeof meet_sdk === "string" ? meet_sdk : null);
      expect(acceptsOfferedCode(url.search)).toBe(choose !== "1");
    }
  });

  it("is not a room code, which is why it reached the picker as one", () => {
    // The premise the redirect rests on. If this ever parsed, the page would
    // go looking for a room instead of redirecting, and nothing below applies.
    expect(embedRoomCode.safeParse(OAUTH).success).toBe(false);
    expect(embedRoomCode.safeParse("ABC123").success).toBe(true);
  });

  it.each(embedVendor.options)("goes back to the %s picker carrying no credential", vendor => {
    const path = embedPickerPath(vendor, { code: OAUTH });
    expect(path).toBe(`/embed/${vendor}?picker=1`);
    // The point of the redirect, stated as the thing that must stay true: the
    // authorization code is out of the address bar, the history and any
    // referrer. Asserted against the value itself, not against `code=`.
    expect(path).not.toContain(OAUTH);
    // And `acceptsOfferedCode` starts saying yes again, without which a
    // participant who installed this way could never be carried into the room
    // somebody is presenting.
    expect(acceptsOfferedCode(new URL(path, "https://x").search)).toBe(true);
  });

  it("adds a fixed marker and keeps only the two allowlisted input parameters", () => {
    expect(embedPickerPath("zoom", { code: OAUTH, choose: "1" })).toBe("/embed/zoom?picker=1&choose=1");
    expect(embedPickerPath("meet", { code: OAUTH, meet_sdk: "abc" })).toBe("/embed/meet?picker=1&meet_sdk=abc");
    // Allowlisted like `embedBase`: a vendor's other query fields are not ours
    // to carry forward.
    expect(embedPickerPath("zoom", { code: OAUTH, state: "xyz", redirect_uri: "https://evil.example" }))
      .toBe("/embed/zoom?picker=1");
  });
});

describe("the way back to the start screen from a room shown without host controls", () => {
  // Owner, 2026-10-07: a closed room in the panel left him nothing to press.
  // Each vendor's start screen is a different address; `zoom-panel-route.test.ts`
  // renders each destination through the real page.
  it("keeps Zoom's choose=1, which refuses a room the call announces", () => {
    expect(embedStartPath("zoom", null)).toBe("/embed/zoom?choose=1");
    expect(embedStartPath("zoom", "abc")).toBe("/embed/zoom?choose=1");
    expect(acceptsOfferedCode(new URL(embedStartPath("zoom", null), "https://x").search)).toBe(false);
  });
  it("drops choose=1 for Meet, where it would hide the Google sign-in, and carries meet_sdk", () => {
    expect(embedStartPath("meet", null)).toBe("/embed/meet");
    expect(embedStartPath("meet", "")).toBe("/embed/meet");
    expect(embedStartPath("meet", "a b&c=d")).toBe("/embed/meet?meet_sdk=a+b%26c%3Dd");
    expect(new URL(embedStartPath("meet", "abc"), "https://x").searchParams.get("choose")).toBeNull();
  });
});

describe("embedPickerHref", () => {
  // An invited attendee's Change room (L13 review 1): the picker, and Meet keeps
  // the add-on's `meet_sdk` so a later full load can reconnect.
  it("is the picker, carrying meet_sdk on Meet only", () => {
    expect(embedPickerHref("zoom", "x")).toBe("/embed/zoom?choose=1");
    expect(embedPickerHref("meet", null)).toBe("/embed/meet?choose=1");
    expect(embedPickerHref("meet", "abc123")).toBe("/embed/meet?choose=1&meet_sdk=abc123");
  });
});
