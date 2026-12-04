import { readFileSync } from "node:fs";

// Parse the actual source, not a JS palette. Rules are flat declaration blocks;
// comment removal prevents prose/examples from masquerading as declarations.
export const tokenCss = readFileSync(new URL("../../../design/tokens.css", import.meta.url), "utf8");
const clean = tokenCss.replace(/\/\*[\s\S]*?\*\//g, "");
const rules = [...clean.matchAll(/([^{}]+)\{([^{}]*)\}/g)];
function declarations(selector: string): Record<string, string> {
  const found = rules.filter(rule => rule[1].trim().replace(/\s+/g, " ") === selector);
  if (found.length !== 1) throw new Error(`Expected one token rule for ${selector}, got ${found.length}`);
  return Object.fromEntries([...found[0][2].matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)]
    .map(([, name, value]) => [name, value.trim()]));
}
export const sharedTokens = declarations(":root");
export const darkPalette = declarations(':root, [data-theme="dark"]');
export const lightPalette = declarations(':root[data-theme="light"]');
export const systemLightPalette = declarations(':root:not([data-theme="dark"])');
export const themeTokens = {
  dark: { ...sharedTokens, ...darkPalette },
  light: { ...sharedTokens, ...lightPalette },
};

/** WCAG 2.x contrast after source-over alpha compositing in sRGB. Never round
 *  the rendered channels or the ratio at the floor. Backgrounds are opaque. */
export function contrast(foreground: string, background: string): number {
  function rgb(hex: string) {
    if (!/^#[a-f\d]{6}$/i.test(hex)) throw new Error(`Expected an opaque six-digit token: ${hex}`);
    return hex.slice(1).match(/../g)!.map(channel => parseInt(channel, 16));
  }
  function luminance(channels: number[]) {
    const linear = channels.map(channel => {
      const srgb = channel / 255;
      return srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
    });
    return linear[0] * 0.2126 + linear[1] * 0.7152 + linear[2] * 0.0722;
  }
  const backdrop = rgb(background);
  const rgba = foreground.match(/^rgba\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d*\.?\d+)\s*\)$/i);
  const rendered = rgba
    ? rgba.slice(1, 4).map((channel, index) => Number(channel) * Number(rgba[4]) + backdrop[index] * (1 - Number(rgba[4])))
    : rgb(foreground);
  const a = luminance(rendered), b = luminance(backdrop);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}
