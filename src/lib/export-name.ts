const MAX_FILENAME_LENGTH = 120;

/** Compatibility decomposition keeps accented Latin names useful without non-ASCII filenames. */
export function exportNameSlug(name: string): string {
  return name.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase()
    .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
}

/** Shared by both downloads and the close receipt; code is the persisted six-character room code. */
export function roomExportFile(room: { code: string; name: string }, kind: "questions" | "surveys" = "questions") {
  const prefix = `askone-${room.code}`;
  const suffix = kind === "surveys" ? "-surveys.csv" : ".csv";
  const slug = exportNameSlug(room.name)
    .slice(0, MAX_FILENAME_LENGTH - prefix.length - suffix.length - 1).replace(/-+$/g, "");
  const fileName = `${prefix}${slug ? `-${slug}` : ""}${suffix}`;
  // Both parameters use the same ASCII slug: UTF-8 clients and fallback clients
  // receive one naming convention, including when the room name has accents.
  return { fileName, contentDisposition: `attachment; filename="${fileName}"; filename*=UTF-8''${encodeURIComponent(fileName)}` };
}
