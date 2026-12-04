import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

/* The quiet variant creeps (`ui-design` skill, method.md, v1.6.0). It is held to
   an allow-list: an icon-only button with an `aria-label`, or a toggle in a
   panel's own head. Text navigation is a link in the primary or secondary
   variant, and every other text button is the secondary. On `2026-11-07`
   eleven text buttons wore it here, six of them navigation (*Next questions*,
   *Open as a participant*, *Sign in*); all eleven are ghost now. This scans
   every use in source, links included (`Btn href` renders a link), so a new
   quiet text control fails until it is on the list with its reason. */

/** Each entry names the allowed context, never a general styling exception. */
const ALLOWED: { file: string; reason: string }[] = [
];

const ROOT = join(__dirname, "..", "..");
function sources(dir: string): string[] {
  return readdirSync(dir).flatMap(name => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sources(path);
    return /\.(tsx|ts)$/.test(name) ? [path] : [];
  });
}

describe("the quiet button variant stays on its allow-list", () => {
  const uses = sources(join(ROOT, "src")).flatMap(path => {
    const file = relative(ROOT, path).split("\\").join("/");
    return readFileSync(path, "utf8").split("\n")
      .map((line, index) => ({ file, line: index + 1, text: line.trim() }))
      .filter(({ text }) => /variant=["{]\s*"?quiet|variant:\s*"quiet"|btn--quiet/.test(text));
  });

  it("finds no quiet button outside the allow-list", () => {
    const stray = uses.filter(use => !ALLOWED.some(allowed => allowed.file === use.file));
    expect(stray.map(use => `${use.file}:${use.line}  ${use.text}`)).toEqual([]);
  });

  it("allows only entries that still exist", () => {
    for (const allowed of ALLOWED) expect(uses.some(use => use.file === allowed.file), allowed.file).toBe(true);
  });
});
