import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

it("keeps answered question rows at full opacity", () => {
  const css = readFileSync(new URL("../../design/kit.css", import.meta.url), "utf8")
    .replace(/\/\*[\s\S]*?\*\//g, "");
  const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
    .filter(([, selector]) => selector.includes("qrow--answered"));
  expect(rules.length).toBeGreaterThan(0);
  for (const [rule, selector, body] of rules) {
    expect(body, `${selector.trim()} must keep readable row ink: ${rule}`).not.toMatch(/\bopacity\s*:/);
  }
});
