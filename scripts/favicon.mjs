/* Renders `src/app/favicon.ico` from `src/app/icon.svg`.
 *
 * The SVG is the tab icon for every browser that can read one. Safari cannot,
 * and search engines, bookmark tools and link unfurlers ask for `/favicon.ico`
 * by convention — which was a 404 until `2026-09-18`. Next cannot generate a
 * favicon from a route (its docs say so), so the file is a checked-in binary,
 * and this script is how it is regenerated when the mark changes: run
 * `node scripts/favicon.mjs`, commit both files together.
 *
 * The ICO holds PNG-compressed 16, 32 and 48px layers, which every browser
 * since Vista reads. sharp rasterises the SVG at high density first so the
 * rounded corners and the lamp stay crisp at 16px. */
import sharp from "sharp";
import { readFileSync, writeFileSync } from "node:fs";

const svg = readFileSync(new URL("../src/app/icon.svg", import.meta.url));
const sizes = [16, 32, 48];

const layers = await Promise.all(
  sizes.map((size) => sharp(svg, { density: 384 }).resize(size, size).png().toBuffer()),
);

// ICONDIR: reserved, type 1 (icon), count.
const header = Buffer.alloc(6);
header.writeUInt16LE(0, 0);
header.writeUInt16LE(1, 2);
header.writeUInt16LE(sizes.length, 4);

// ICONDIRENTRY per layer: width, height (0 means 256), palette 0, reserved 0,
// planes 1, bit depth 32, byte length, byte offset.
let offset = 6 + 16 * sizes.length;
const entries = layers.map((png, i) => {
  const size = sizes[i];
  const entry = Buffer.alloc(16);
  entry.writeUInt8(size === 256 ? 0 : size, 0);
  entry.writeUInt8(size === 256 ? 0 : size, 1);
  entry.writeUInt8(0, 2);
  entry.writeUInt8(0, 3);
  entry.writeUInt16LE(1, 4);
  entry.writeUInt16LE(32, 6);
  entry.writeUInt32LE(png.length, 8);
  entry.writeUInt32LE(offset, 12);
  offset += png.length;
  return entry;
});

const out = new URL("../src/app/favicon.ico", import.meta.url);
writeFileSync(out, Buffer.concat([header, ...entries, ...layers]));
console.log(`favicon.ico: ${sizes.join("/")}px, ${offset} bytes`);
