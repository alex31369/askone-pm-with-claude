import { z } from "zod";
import { SLIDES_COPY as copy } from "./google-slides-copy";

/** The read mask excludes all slide text, notes, images, titles and URLs.
 * IDs are inspected to find only the objects this add-on created. */
export const SLIDES_READ_FIELDS = "revisionId,pageSize,slides(objectId,pageElements(objectId))";
export const presentationIndex = z.object({
  revisionId: z.string().min(1),
  pageSize: z.object({ width: z.object({ magnitude: z.number().positive(), unit: z.enum(["PT", "EMU"]) }),
    height: z.object({ magnitude: z.number().positive(), unit: z.enum(["PT", "EMU"]) }) }),
  slides: z.array(z.object({ objectId: z.string(), pageElements: z.array(z.object({ objectId: z.string() })).default([]) })).default([]),
});
export type PresentationIndex = z.infer<typeof presentationIndex>;
export type SlideRequest = Record<string, unknown>;
const ownedPage = /^askone_join_[a-f0-9]{32}$/;
export function joinSlideId(requestId: string): string { return `askone_join_${z.uuid().parse(requestId).replaceAll("-", "").toLowerCase()}`; }
const pointSize = (value: { magnitude: number; unit: "PT" | "EMU" }) => value.magnitude / (value.unit === "EMU" ? 12700 : 1);

/** Build one atomic update. Never use replaceAllText, page deletion, or any
 * object id supplied by a card. User objects on an AskOne page survive too. */
export function buildJoinSlideRequests(index: PresentationIndex, code: string, origin: string, insertId?: string): { requests: SlideRequest[]; count: number } {
  if (insertId && !ownedPage.test(insertId)) throw new Error("invalid_join_slide_id");
  const requests: SlideRequest[] = [];
  const pages = index.slides.filter(page => ownedPage.test(page.objectId));
  if (insertId && !pages.some(page => page.objectId === insertId)) {
    requests.push({ createSlide: { objectId: insertId, slideLayoutReference: { predefinedLayout: "BLANK" } } });
    requests.push({ updatePageProperties: { objectId: insertId, pageProperties: { pageBackgroundFill: {
      solidFill: { color: { rgbColor: { red: 1, green: 1, blue: 1 } }, alpha: 1 },
    } }, fields: "pageBackgroundFill" } });
    pages.push({ objectId: insertId, pageElements: [] });
  }
  const width = pointSize(index.pageSize.width), height = pointSize(index.pageSize.height);
  const scale = Math.min(width / 720, height / 405);
  const left = (width - 720 * scale) / 2, top = (height - 405 * scale) / 2;
  const properties = (pageId: string, x: number, y: number, w: number, h: number) => ({
    pageObjectId: pageId, size: { width: { magnitude: w, unit: "PT" }, height: { magnitude: h, unit: "PT" } },
    transform: { scaleX: scale, scaleY: scale, translateX: left + x * scale, translateY: top + y * scale, unit: "PT" },
  });
  for (const page of pages) {
    const known = new Set(page.pageElements.map(item => item.objectId));
    const shape = (suffix: string, value: string, x: number, y: number, w: number, h: number, size: number) => {
      const objectId = `${page.objectId}_${suffix}`;
      if (known.has(objectId)) requests.push({ deleteText: { objectId, textRange: { type: "ALL" } } });
      else requests.push({ createShape: { objectId, shapeType: "TEXT_BOX", elementProperties: properties(page.objectId, x, y, w, h) } });
      requests.push({ insertText: { objectId, insertionIndex: 0, text: value } });
      requests.push({ updateTextStyle: { objectId, textRange: { type: "ALL" }, style: { fontFamily: "Arial", fontSize: { magnitude: size, unit: "PT" },
        foregroundColor: { opaqueColor: { rgbColor: { red: 0.07, green: 0.06, blue: 0.09 } } } }, fields: "fontFamily,fontSize,foregroundColor" } });
    };
    shape("title", copy.joinTitle, 40, 55, 420, 55, 32);
    shape("code", code, 40, 125, 420, 90, 60);
    shape("url", new URL(`/r/${code}`, origin).href, 40, 230, 420, 65, 21);
    shape("hint", copy.joinHint, 40, 315, 620, 40, 18);
    const imageId = `${page.objectId}_qr`;
    const url = new URL(`/api/slides/qr/${code}`, origin).href;
    requests.push(known.has(imageId)
      ? { replaceImage: { imageObjectId: imageId, url, imageReplaceMethod: "CENTER_INSIDE" } }
      : { createImage: { objectId: imageId, url, elementProperties: properties(page.objectId, 470, 105, 210, 210) } });
  }
  return { requests, count: pages.length };
}
