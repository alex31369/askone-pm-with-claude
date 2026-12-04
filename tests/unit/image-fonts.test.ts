import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it, vi } from "vitest";

// The filesystem adapter returns synthetic bytes here: this pins disk-only,
// cached loading and font registration, not Satori's decoding of font files.
// landing.spec.ts renders/parses the three real ImageResponse endpoints.
const mocks = vi.hoisted(() => ({ readFile: vi.fn(async (_path: string) => Buffer.from("font fixture")) }));
vi.mock("server-only", () => ({}));
vi.mock("node:fs/promises", () => ({ readFile: mocks.readFile }));
import { imageFonts } from "@/lib/image-fonts";

it("loads static WOFF fonts once from installed packages, without request-time network", async () => {
  const fetch = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("Images may not download fonts"));
  try {
    const first = imageFonts();
    expect(imageFonts()).toBe(first);
    const fonts = await first;
    expect(fonts.map(({ name, weight, style }) => ({ name, weight, style }))).toEqual([
      { name: "Bricolage Grotesque", weight: 600, style: "normal" },
      { name: "Bricolage Grotesque", weight: 700, style: "normal" },
      { name: "Figtree", weight: 400, style: "normal" },
      { name: "Figtree", weight: 500, style: "normal" },
    ]);
    expect(mocks.readFile.mock.calls.map(call => String(call[0]))).toEqual([
      join(process.cwd(), "node_modules/@fontsource/bricolage-grotesque/files/bricolage-grotesque-latin-600-normal.woff"),
      join(process.cwd(), "node_modules/@fontsource/bricolage-grotesque/files/bricolage-grotesque-latin-700-normal.woff"),
      join(process.cwd(), "node_modules/@fontsource/figtree/files/figtree-latin-400-normal.woff"),
      join(process.cwd(), "node_modules/@fontsource/figtree/files/figtree-latin-500-normal.woff"),
    ]);
    expect(fetch).not.toHaveBeenCalled();
  } finally {
    fetch.mockRestore();
  }
});

it("passes the local font contract to every generated image and removes the uppercase eyebrow", () => {
  for (const path of ["opengraph-image.tsx", "r/[code]/opengraph-image.tsx", "apple-icon.tsx"]) {
    const source = readFileSync(new URL(`../../src/app/${path}`, import.meta.url), "utf8");
    expect(source).toContain("fonts: await imageFonts()");
    expect(source).not.toMatch(/textTransform:\s*["']uppercase/);
    expect(source).not.toMatch(/\bfetch\s*\(/);
    if (path !== "apple-icon.tsx") {
      expect(source).toContain('fontFamily: "Figtree"');
      expect(source).toContain('fontFamily: "Bricolage Grotesque"');
    }
  }
});
