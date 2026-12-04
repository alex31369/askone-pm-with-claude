import { describe, expect, it } from "vitest";
import { themeTokens } from "./support/theme-tokens";

/* Tints keep their base hue, measured (the design method, "Colour and state").
 * The amber washes were translucent amber composited in sRGB onto a plum
 * ground, which landed at OKLCH hue 1° (the lit panel head), 39° (a marquee
 * cell on the house) and 25° (the pinned row) against amber's 74°: a warm grey
 * on the dark palette (design review `2026-11-06`, the skill's color.py). They
 * are now opaque colours mixed in OKLCH on amber's hue, one per surface. This
 * reads each token as the browser will paint it — converted to 8-bit sRGB,
 * then measured back — so a value outside the gamut, or one rounded off its
 * hue, fails here rather than on someone's screen. */

function srgbFromOklch(value: string): number[] {
  const match = value.match(/^oklch\(\s*([\d.]+)%\s+([\d.]+)\s+([\d.]+)\s*\)$/);
  if (!match) throw new Error(`Expected oklch(L% C H): ${value}`);
  const [L, C, H] = [Number(match[1]) / 100, Number(match[2]), Number(match[3])];
  const a = C * Math.cos(H * Math.PI / 180), b = C * Math.sin(H * Math.PI / 180);
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.2914855480 * b) ** 3;
  const linear = [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s,
  ];
  for (const channel of linear) expect(channel, `${value} is outside sRGB`).toBeGreaterThanOrEqual(-1e-4);
  for (const channel of linear) expect(channel, `${value} is outside sRGB`).toBeLessThanOrEqual(1 + 1e-4);
  return linear.map(channel => {
    const clamped = Math.min(1, Math.max(0, channel));
    return Math.round((clamped <= 0.0031308 ? 12.92 * clamped : 1.055 * clamped ** (1 / 2.4) - 0.055) * 255);
  });
}

function hex(value: string): number[] {
  if (!/^#[\da-f]{6}$/i.test(value)) throw new Error(`Expected a six-digit token: ${value}`);
  return value.slice(1).match(/../g)!.map(channel => parseInt(channel, 16));
}

/** OKLCH of an 8-bit sRGB colour, as `scripts/color.py` measures it. */
function oklch([r, g, b]: number[]): { L: number; C: number; H: number } {
  const linear = [r, g, b].map(channel => {
    const c = channel / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  const l = Math.cbrt(0.4122214708 * linear[0] + 0.5363325363 * linear[1] + 0.0514459929 * linear[2]);
  const m = Math.cbrt(0.2119034982 * linear[0] + 0.6806995451 * linear[1] + 0.1073969566 * linear[2]);
  const s = Math.cbrt(0.0883024619 * linear[0] + 0.2817188376 * linear[1] + 0.6299787005 * linear[2]);
  const L = 0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s;
  const a = 1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s;
  const bb = 0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s;
  return { L, C: Math.hypot(a, bb), H: ((Math.atan2(bb, a) * 180) / Math.PI + 360) % 360 };
}

const washes = { "--amber-panel-wash": "--panel", "--amber-marquee-wash": "--house" } as const;

describe("the amber washes keep amber's hue in both palettes", () => {
  it("measures amber itself as the base", () => {
    expect(oklch(hex(themeTokens.dark["--amber"])).H).toBeCloseTo(74.4, 0);
  });
  for (const [theme, tokens] of Object.entries(themeTokens)) {
    const amber = oklch(hex(tokens["--amber"])).H;
    for (const [wash, surface] of Object.entries(washes)) {
      it(`${theme}: ${wash} on ${surface} is within 8° of amber and reads as a tint, not a grey`, () => {
        const painted = oklch(srgbFromOklch(tokens[wash]));
        const drift = Math.abs(((painted.H - amber + 540) % 360) - 180);
        expect(drift, `${wash} paints at hue ${painted.H.toFixed(1)}°`).toBeLessThanOrEqual(8);
        expect(painted.C, `${wash} chroma`).toBeGreaterThanOrEqual(0.01);
        // A wash is a step off its surface, not a fill: within 0.08 of its lightness.
        expect(Math.abs(painted.L - oklch(hex(tokens[surface])).L)).toBeLessThanOrEqual(0.08);
      });
    }
  }
});

/* Call 1 (owner, `2026-11-07`): data and position are not the accent. The data
 * ink and the pinned row's wash are the reading ink at an alpha, so they carry
 * no hue of their own and cannot drift toward amber when a palette is retuned. */
describe("data and position wear the reading ink, not the accent", () => {
  for (const [theme, tokens] of Object.entries(themeTokens)) {
    for (const token of ["--data-ink", "--pinned-wash"]) {
      it(`${theme}: ${token} is --text at an alpha`, () => {
        const match = tokens[token]?.match(/^rgba\(\s*(\d+),\s*(\d+),\s*(\d+),\s*(\.\d+)\s*\)$/);
        expect(match, `${token}: ${tokens[token]}`).not.toBeNull();
        expect(match!.slice(1, 4).map(Number)).toEqual(hex(tokens["--text"]));
      });
    }
    it(`${theme}: no amber pinned wash survives`, () => {
      expect(tokens["--amber-pinned-wash"]).toBeUndefined();
    });
  }
});
