import { describe, expect, it } from "vitest";
import { exportNameSlug, roomExportFile } from "@/lib/export-name";

// Pure filename formatting: no browser, database or transport is substituted.
describe("export room-name slug", () => {
  it.each([
    ["Product office hours", "product-office-hours"],
    ["  Product___ / office---hours!!!  ", "product-office-hours"],
    ["Café déjà vu — Ångström", "cafe-deja-vu-angstrom"],
    ["Cafe\u0301 de\u0301ja\u0300 vu", "cafe-deja-vu"],
    ["Ｆｕｌｌ １２３ ﬁnal", "full-123-final"],
    ["Product 🚀 office 中文 hours", "product-office-hours"],
    ["../../Room\r\n\"; filename*=evil\\name%20", "room-filename-evil-name-20"],
    ["🚀💬", ""], ["中文会议", ""], [" / . -- ; ", ""], ["", ""],
  ])("turns %j into %j", (input, expected) => {
    expect(exportNameSlug(input)).toBe(expected);
  });
});

describe("shared export filename", () => {
  it.each([
    ["questions", "askone-MBKHCN-product-office-hours.csv"],
    ["surveys", "askone-MBKHCN-product-office-hours-surveys.csv"],
  ] as const)("keeps code first and the %s suffix intact", (kind, expected) => {
    expect(roomExportFile({ code: "MBKHCN", name: "Product office hours" }, kind).fileName).toBe(expected);
  });

  it.each(["questions", "surveys"] as const)("caps the complete %s filename, trimming a hyphen at the cut", kind => {
    for (const name of ["A".repeat(500), "ab ".repeat(200)]) {
      const { fileName } = roomExportFile({ code: "MBKHCN", name }, kind);
      expect(fileName.length).toBeLessThanOrEqual(120);
      expect(Buffer.byteLength(fileName, "utf8")).toBe(fileName.length);
      expect(fileName).toMatch(/^askone-MBKHCN-[a-z0-9]+(?:-[a-z0-9]+)*\.csv$/);
      expect(fileName.endsWith(kind === "surveys" ? "-surveys.csv" : ".csv")).toBe(true);
    }
    expect(roomExportFile({ code: "MBKHCN", name: "A".repeat(500) }, kind).fileName).toHaveLength(120);
  });

  it.each(["🚀💬", "中文会议", "/.\\---"])("omits the empty slug for %j in either export", name => {
    expect(roomExportFile({ code: "MBKHCN", name }).fileName).toBe("askone-MBKHCN.csv");
    expect(roomExportFile({ code: "MBKHCN", name }, "surveys").fileName).toBe("askone-MBKHCN-surveys.csv");
  });

  it("sends quoted ASCII fallback and RFC 5987 UTF-8 parameters with the same accented-name slug", () => {
    const output = roomExportFile({ code: "MBKHCN", name: "Café d’été" });
    expect(output).toEqual({
      fileName: "askone-MBKHCN-cafe-d-ete.csv",
      contentDisposition: 'attachment; filename="askone-MBKHCN-cafe-d-ete.csv"; filename*=UTF-8\'\'askone-MBKHCN-cafe-d-ete.csv',
    });
    const encoded = output.contentDisposition.split("filename*=UTF-8''")[1];
    expect(encoded).toBe(encodeURIComponent(output.fileName));
    expect(decodeURIComponent(encoded)).toBe(output.fileName);
  });
});
