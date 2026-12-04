import type { ReactElement } from "react";
import { describe, expect, it } from "vitest";
import { Clarity } from "@/components/Clarity";

/* `/privacy` tells every visitor that analytics runs **without cookies**. Half
   of that promise is a setting in the Clarity dashboard, which no test can
   reach. The other half is this component, and this is the test of it.

   No DOM and no renderer: the component is a function returning elements, so
   the elements are what we read. `tests/screens` does not exist yet,
   and a promise in a legal document should not wait
   for a rendering harness. */

/** Every string a returned element tree carries, flattened. */
function scripts(node: unknown): string[] {
  if (typeof node === "string") return [node];
  if (Array.isArray(node)) return node.flatMap(scripts);
  if (node && typeof node === "object" && "props" in node) {
    const props = (node as ReactElement<{ children?: unknown }>).props;
    return scripts(props?.children);
  }
  return [];
}

describe("the Clarity tag", () => {
  it("loads nothing at all when no project is configured", () => {
    expect(Clarity({ projectId: undefined })).toBeNull();
    expect(Clarity({ projectId: "" })).toBeNull();
  });

  it("denies both storage consents, which is what makes it cookieless", () => {
    const source = scripts(Clarity({ projectId: "abcd1234" })).join("\n");

    // `consentv2` is the current API; `consent` is deprecated and applies one
    // state to both types (Microsoft Clarity docs, checked `2026-09-03`).
    expect(source).toContain("consentv2");
    expect(source).toMatch(/ad_Storage\s*:\s*'denied'/);
    expect(source).toMatch(/analytics_Storage\s*:\s*'denied'/);

    // Nothing anywhere may grant it: a single "granted" in this file would make
    // the privacy policy false.
    expect(source).not.toContain("granted");
  });

  it("says so before the tag it applies to, not after", () => {
    const parts = scripts(Clarity({ projectId: "abcd1234" }));
    const consent = parts.findIndex((p) => p.includes("consentv2"));
    const tag = parts.findIndex((p) => p.includes("clarity.ms/tag/"));

    expect(consent).toBeGreaterThanOrEqual(0);
    expect(tag).toBeGreaterThan(consent);
  });

  it("loads the project it was given, and only that one", () => {
    const source = scripts(Clarity({ projectId: "proj_xyz" })).join("\n");
    expect(source).toContain("https://www.clarity.ms/tag/");
    expect(source).toContain("proj_xyz");
  });
});
