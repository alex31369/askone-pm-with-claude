import "server-only";
import { readFile } from "node:fs/promises";
import { join } from "node:path";

/* Satori cannot use next/font's generated browser assets, and cannot decode
 * WOFF2. These pinned Fontsource packages carry static Latin WOFFs under the
 * SIL Open Font License 1.1; their LICENSE files ship with the packages.
 * Read only local disk, once per server process, including for dynamic room
 * cards. Explicit paths let Next trace exactly the four files into deployment.
 * The UI still loads its two variable faces exclusively through next/font. */
async function loadImageFonts() {
  const [display, headline, reading, label] = await Promise.all([
    readFile(join(process.cwd(), "node_modules/@fontsource/bricolage-grotesque/files/bricolage-grotesque-latin-600-normal.woff")),
    readFile(join(process.cwd(), "node_modules/@fontsource/bricolage-grotesque/files/bricolage-grotesque-latin-700-normal.woff")),
    readFile(join(process.cwd(), "node_modules/@fontsource/figtree/files/figtree-latin-400-normal.woff")),
    readFile(join(process.cwd(), "node_modules/@fontsource/figtree/files/figtree-latin-500-normal.woff")),
  ]);
  return [
    { name: "Bricolage Grotesque", data: display, weight: 600 as const, style: "normal" as const },
    { name: "Bricolage Grotesque", data: headline, weight: 700 as const, style: "normal" as const },
    { name: "Figtree", data: reading, weight: 400 as const, style: "normal" as const },
    { name: "Figtree", data: label, weight: 500 as const, style: "normal" as const },
  ];
}

let fonts: ReturnType<typeof loadImageFonts> | undefined;
export function imageFonts() {
  return fonts ??= loadImageFonts();
}
