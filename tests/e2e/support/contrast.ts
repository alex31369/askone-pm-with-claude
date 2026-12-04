import { expect, type Locator } from "@playwright/test";

/** Measure the loaded browser's colors, including translucent ancestor fills.
 * Unsupported image backgrounds fail explicitly instead of claiming contrast
 * against a token pair that is not what the browser painted. */
export async function expectTextContrast(labels: Locator, minimum = 4.5) {
  await expect.poll(() => labels.evaluateAll(elements => {
    type Color = [number, number, number, number];
    function color(value: string): Color {
      const rgb = value.match(/^rgba?\(([^)]+)\)$/);
      const srgb = value.match(/^color\(srgb\s+([^)]+)\)$/);
      if (!rgb && !srgb) throw new Error(`Unsupported computed color: ${value}`);
      const channels = (rgb ?? srgb)![1].split(/[\s,/]+/).filter(Boolean).map(Number);
      if (channels.some(channel => !Number.isFinite(channel))) throw new Error(`Invalid computed color: ${value}`);
      const scale = rgb ? 255 : 1;
      return [channels[0] / scale, channels[1] / scale, channels[2] / scale, channels[3] ?? 1];
    }
    function over(front: Color, back: Color): Color {
      const alpha = front[3] + back[3] * (1 - front[3]);
      if (!alpha) return [0, 0, 0, 0];
      return [0, 1, 2].map(index => (front[index] * front[3] + back[index] * back[3] * (1 - front[3])) / alpha)
        .concat(alpha) as Color;
    }
    function luminance(channels: Color) {
      const linear = channels.slice(0, 3).map(channel => channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4);
      return linear[0] * 0.2126 + linear[1] * 0.7152 + linear[2] * 0.0722;
    }
    const ratios = elements.map(element => {
      let ink = color(getComputedStyle(element).color), ground: Color = [0, 0, 0, 0];
      for (let layer: Element | null = element; layer; layer = layer.parentElement) {
        const style = getComputedStyle(layer);
        if (style.backgroundImage !== "none") throw new Error(`Unmeasured background image behind ${element.textContent}`);
        const background = color(style.backgroundColor);
        ink = over(ink, background);
        ground = over(ground, background);
        // Opacity applies to each fully composed layer, including its children.
        ink[3] *= Number(style.opacity);
        ground[3] *= Number(style.opacity);
      }
      if (ground[3] < 1) throw new Error(`No opaque backdrop behind ${element.textContent}`);
      const a = luminance(ink), b = luminance(ground);
      return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
    });
    // Every retry reads the whole group. An empty match must not pass; use the
    // weakest unrounded ratio so one unreadable recipient fails the check.
    return ratios.length ? Math.min(...ratios) : 0;
  }), { message: `Rendered text contrast is at least ${minimum}:1` }).toBeGreaterThanOrEqual(minimum);
}
