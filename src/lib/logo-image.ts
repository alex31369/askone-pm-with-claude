/** Header inspection only: the browser decodes the raster, never an SVG/script. */
export const MAX_LOGO_BYTES = 256 * 1024;
export const MAX_LOGO_SIDE = 1024;
export function inspectLogo(bytes: Uint8Array): { contentType: "image/png" | "image/jpeg" | "image/webp"; width: number; height: number } {
  const fail = (): never => { throw new Error("Use a PNG, JPEG or WebP up to 256 KB and 1024 pixels on its longest side."); };
  if (!bytes.length || bytes.length > MAX_LOGO_BYTES) return fail();
  const b = Buffer.from(bytes);
  const result = (contentType: "image/png" | "image/jpeg" | "image/webp", width: number, height: number) => {
    if (width < 1 || height < 1 || Math.max(width, height) > MAX_LOGO_SIDE) return fail();
    return { contentType, width, height };
  };
  if (b.length >= 33 && b.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10]))
    && b.readUInt32BE(8) === 13 && b.toString("ascii", 12, 16) === "IHDR") {
    return result("image/png", b.readUInt32BE(16), b.readUInt32BE(20));
  }
  if (b.length >= 4 && b[0] === 0xff && b[1] === 0xd8) {
    let at = 2;
    while (at < b.length) {
      if (b[at++] !== 0xff) return fail();
      while (b[at] === 0xff) at++;
      const marker = b[at++];
      if (marker === undefined || marker === 0xda || marker === 0xd9) return fail();
      if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
      if (at + 2 > b.length) return fail();
      const length = b.readUInt16BE(at);
      if (length < 2 || at + length > b.length) return fail();
      if ([0xc0,0xc1,0xc2,0xc3,0xc5,0xc6,0xc7,0xc9,0xca,0xcb,0xcd,0xce,0xcf].includes(marker)) {
        if (length < 8) return fail();
        return result("image/jpeg", b.readUInt16BE(at + 5), b.readUInt16BE(at + 3));
      }
      at += length;
    }
  }
  if (b.length >= 25 && b.toString("ascii",0,4) === "RIFF" && b.toString("ascii",8,12) === "WEBP"
    && b.readUInt32LE(4) + 8 === b.length) {
    const kind = b.toString("ascii",12,16), length = b.readUInt32LE(16);
    if (20 + length > b.length) return fail();
    if (kind === "VP8X" && length === 10 && b.length >= 30) {
      return result("image/webp", 1 + b.readUIntLE(24,3), 1 + b.readUIntLE(27,3));
    }
    if (kind === "VP8L" && length >= 5 && b[20] === 0x2f) {
      const bits = b.readUInt32LE(21);
      return result("image/webp", (bits & 0x3fff) + 1, ((bits >>> 14) & 0x3fff) + 1);
    }
    if (kind === "VP8 " && length >= 10 && b[23] === 0x9d && b[24] === 0x01 && b[25] === 0x2a) {
      return result("image/webp", b.readUInt16LE(26) & 0x3fff, b.readUInt16LE(28) & 0x3fff);
    }
  }
  return fail();
}
