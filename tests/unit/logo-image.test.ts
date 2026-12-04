import { describe, expect, it } from "vitest";
import { inspectLogo, MAX_LOGO_BYTES } from "@/lib/logo-image";

// Real header parser; synthetic headers deliberately do not claim full decoding.
export function png(width = 120, height = 40) {
  const b = Buffer.alloc(33); Buffer.from([137,80,78,71,13,10,26,10]).copy(b);
  b.writeUInt32BE(13,8); b.write("IHDR",12); b.writeUInt32BE(width,16); b.writeUInt32BE(height,20); return b;
}
function jpeg(width = 120, height = 40) {
  const b = Buffer.from([255,216,255,224,0,4,0,0,255,192,0,8,8,0,0,0,0,1]);
  b.writeUInt16BE(height,13); b.writeUInt16BE(width,15); return b;
}
function webp(kind: "VP8X" | "VP8L" | "VP8 ", width = 120, height = 40) {
  const b = Buffer.alloc(30); b.write("RIFF"); b.writeUInt32LE(22,4); b.write("WEBP",8); b.write(kind,12); b.writeUInt32LE(10,16);
  if (kind === "VP8X") { b.writeUIntLE(width-1,24,3); b.writeUIntLE(height-1,27,3); }
  if (kind === "VP8L") { b[20]=47; b.writeUInt32LE(((height-1)<<14)|(width-1),21); }
  if (kind === "VP8 ") { b[23]=157; b[24]=1; b[25]=42; b.writeUInt16LE(width,26); b.writeUInt16LE(height,28); }
  return b;
}
describe("logo magic and dimensions", () => {
  it.each([[png(), "image/png"], [jpeg(), "image/jpeg"], ...(["VP8X","VP8L","VP8 "] as const).map(kind => [webp(kind), "image/webp"] as const)] as const)
  ("accepts raster headers without a filename or MIME claim", (bytes, contentType) => {
    expect(inspectLogo(bytes)).toEqual({ contentType, width: 120, height: 40 });
  });
  it.each([Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'), Buffer.alloc(MAX_LOGO_BYTES+1),
    png(1025,1), png(1,1025), png(0,1), jpeg(1025), webp("VP8X",1025), webp("VP8L",1025), webp("VP8 ",1025),
    png().subarray(0,24), jpeg().subarray(0,14), Buffer.from([255,216,255,224,255,255])])
  ("refuses non-raster, oversize and truncated data", bytes => expect(() => inspectLogo(bytes)).toThrow());
  it("accepts the pixel boundary", () => expect(inspectLogo(png(1024,1024)).width).toBe(1024));
});
