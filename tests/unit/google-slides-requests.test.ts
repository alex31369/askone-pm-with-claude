import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { buildJoinSlideRequests, joinSlideId, presentationIndex, SLIDES_READ_FIELDS, type PresentationIndex } from "@/lib/google-slides-requests";
import { SlidesApiUnavailable, writeJoinSlides } from "@/lib/google-slides-api";

// Pure real request construction and transport. fetch is a local double: these
// tests never contact Google, write a presentation or persist a provider token.
const origin = "https://askone.test";
const requestId = "a1111111-1111-4111-8111-111111111111";
const first = `askone_join_${requestId.replaceAll("-", "")}`;
const second = "askone_join_b2222222222242228222222222222222";
const children = ["title", "code", "url", "hint", "qr"];
const index = (slides: PresentationIndex["slides"] = []): PresentationIndex => ({
  revisionId: "revision-before-write", pageSize: { width: { magnitude: 720, unit: "PT" }, height: { magnitude: 405, unit: "PT" } }, slides,
});
const page = (objectId: string, suffixes = children) => ({ objectId, pageElements: suffixes.map(suffix => ({ objectId: `${objectId}_${suffix}` })) });
const entries = (requests: Record<string, unknown>[], kind: string) => requests.filter(request => kind in request).map(request => request[kind] as Record<string, unknown>);
const jsonResponse = (value: unknown) => new Response(JSON.stringify(value), { headers: { "content-type": "application/json" } });

describe("Google Slides join-object request construction", () => {
  it("uses a deterministic request UUID page ID and refuses any other insertion ID", () => {
    expect(joinSlideId(requestId)).toBe(first);
    expect(joinSlideId(requestId)).toBe(joinSlideId(requestId));
    expect(() => joinSlideId("user-chosen-page")).toThrow();
    for (const invalid of ["user-slide", "askone_join_ABC234", `${first}_extra`, `prefix_${first}`, "askone_join_" + "A".repeat(32)]) {
      expect(() => buildJoinSlideRequests(index(), "ABC234", origin, invalid)).toThrow("invalid_join_slide_id");
    }
  });
  it("recognizes only exact owned page IDs and never changes another page or user-added object", () => {
    const otherPages = ["user-slide", "askone_join_ABC234", `${first}_copy`, `x_${first}`, "askone_join_" + "A".repeat(32)];
    const document = index([
      ...otherPages.map(id => page(id)),
      { ...page(first), pageElements: [...page(first).pageElements, { objectId: "user-added-note" }, { objectId: `${first}_url_suffix` }] },
    ]);
    const built = buildJoinSlideRequests(document, "ABC234", origin);
    expect(built.count).toBe(1);
    const touched = built.requests.flatMap(request => Object.values(request).map(value => value as Record<string, unknown>))
      .flatMap(value => [value.objectId, value.imageObjectId].filter((id): id is string => typeof id === "string"));
    expect(new Set(touched)).toEqual(new Set(children.map(suffix => `${first}_${suffix}`)));
    expect(entries(built.requests, "createSlide")).toEqual([]);
    expect(entries(built.requests, "createShape")).toEqual([]);
    expect(entries(built.requests, "createImage")).toEqual([]);
    for (const kind of ["replaceAllText", "deleteObject", "deleteSlide"]) expect(entries(built.requests, kind)).toEqual([]);
    const serialized = JSON.stringify(built.requests);
    expect(serialized).not.toContain("user-added-note"); expect(serialized).not.toContain(`${first}_url_suffix`);
  });
  it("updates every owned page, replacing only expected existing children and creating missing ones", () => {
    const built = buildJoinSlideRequests(index([page(first), page(second, ["title", "qr"])]), "ABC234", origin);
    expect(built.count).toBe(2);
    expect(entries(built.requests, "insertText")).toHaveLength(8);
    expect(entries(built.requests, "deleteText")).toHaveLength(5);
    expect(entries(built.requests, "createShape").map(value => value.objectId)).toEqual([`${second}_code`, `${second}_url`, `${second}_hint`]);
    expect(entries(built.requests, "replaceImage")).toEqual([first, second].map(id => ({
      imageObjectId: `${id}_qr`, url: `${origin}/api/slides/qr/ABC234`, imageReplaceMethod: "CENTER_INSIDE",
    })));
    for (const id of [first, second]) {
      expect(entries(built.requests, "insertText")).toContainEqual({ objectId: `${id}_code`, insertionIndex: 0, text: "ABC234" });
      expect(entries(built.requests, "insertText")).toContainEqual({ objectId: `${id}_url`, insertionIndex: 0, text: `${origin}/r/ABC234` });
    }
  });
  it("inserts once using deterministic objects, refreshes old pages and safely reconstructs a retry", () => {
    const built = buildJoinSlideRequests(index([page(second)]), "ABC234", origin, first);
    expect(built.count).toBe(2);
    expect(entries(built.requests, "createSlide")).toEqual([{ objectId: first, slideLayoutReference: { predefinedLayout: "BLANK" } }]);
    expect(entries(built.requests, "createShape").map(value => value.objectId)).toEqual(children.filter(suffix => suffix !== "qr").map(suffix => `${first}_${suffix}`));
    const created = entries(built.requests, "createImage");
    expect(created).toHaveLength(1);
    expect(created[0]).toMatchObject({ objectId: `${first}_qr`, url: `${origin}/api/slides/qr/ABC234`, elementProperties: {
      pageObjectId: first, size: { width: { magnitude: 210, unit: "PT" }, height: { magnitude: 210, unit: "PT" } },
    } });
    expect(entries(built.requests, "replaceImage")).toHaveLength(1);
    const retried = buildJoinSlideRequests(index([page(second), page(first)]), "ABC234", origin, first);
    expect(retried.count).toBe(2); expect(entries(retried.requests, "createSlide")).toEqual([]);
    expect(entries(retried.requests, "createShape")).toEqual([]); expect(entries(retried.requests, "createImage")).toEqual([]);
    expect(entries(retried.requests, "replaceImage")).toHaveLength(2);
  });
  it("does not add slides during Update and keeps the image within the requested page geometry", () => {
    expect(buildJoinSlideRequests(index([page("user-slide")]), "ABC234", origin)).toEqual({ count: 0, requests: [] });
    const document = index();
    document.pageSize = { width: { magnitude: 720 * 12700, unit: "EMU" }, height: { magnitude: 405 * 12700, unit: "EMU" } };
    const built = buildJoinSlideRequests(document, "ABC234", origin, first);
    const image = entries(built.requests, "createImage")[0];
    expect(image).toMatchObject({ elementProperties: { transform: { scaleX: 1, scaleY: 1, translateX: 470, translateY: 105, unit: "PT" } } });
    for (const value of [...entries(built.requests, "createImage"), ...entries(built.requests, "replaceImage")]) {
      const url = new URL(String(value.url));
      expect(url.origin).toBe(origin); expect(url.pathname).toBe("/api/slides/qr/ABC234"); expect(url.search).toBe("");
    }
  });
  it("reads only object IDs, dimensions and revision, stripping provider text and titles", () => {
    expect(SLIDES_READ_FIELDS).toBe("revisionId,pageSize,slides(objectId,pageElements(objectId))");
    expect(SLIDES_READ_FIELDS).not.toMatch(/text|title|content|notes|imageUrl/i);
    const parsed = presentationIndex.parse({ ...index(), title: "private deck title", slides: [{
      objectId: first, pageElements: [{ objectId: `${first}_title`, shape: { text: "private deck body" } }], speakerNotes: "private notes",
    }] });
    expect(JSON.stringify(parsed)).not.toMatch(/private|speakerNotes|shape/);
  });
});

describe("Google Slides transient API transport", () => {
  it("uses a minimal uncached read and one atomic revision-bound write with the supplied transient token", async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(jsonResponse(index([page(first), page(second)])))
      .mockResolvedValueOnce(jsonResponse({}));
    expect(await writeJoinSlides("active_deck-123", "transient-token", "ABC234", origin, undefined, fetcher)).toBe(2);
    expect(fetcher).toHaveBeenCalledTimes(2);
    const [readUrl, readOptions] = fetcher.mock.calls[0];
    const url = new URL(String(readUrl));
    expect(url.origin).toBe("https://slides.googleapis.com"); expect(url.pathname).toBe("/v1/presentations/active_deck-123");
    expect([...url.searchParams]).toEqual([["fields", SLIDES_READ_FIELDS]]);
    expect(readOptions).toMatchObject({ headers: { authorization: "Bearer transient-token" }, cache: "no-store", redirect: "error" });
    expect(readOptions?.signal).toBeInstanceOf(AbortSignal);
    const [writeUrl, writeOptions] = fetcher.mock.calls[1];
    expect(writeUrl).toBe("https://slides.googleapis.com/v1/presentations/active_deck-123:batchUpdate");
    expect(writeOptions).toMatchObject({ method: "POST", cache: "no-store", redirect: "error",
      headers: { authorization: "Bearer transient-token", "content-type": "application/json" } });
    expect(writeOptions?.signal).toBeInstanceOf(AbortSignal);
    const body = JSON.parse(String(writeOptions?.body)) as { requests: Record<string, unknown>[]; writeControl: unknown };
    expect(body.writeControl).toEqual({ requiredRevisionId: "revision-before-write" });
    expect(body.requests).toEqual(buildJoinSlideRequests(index([page(first), page(second)]), "ABC234", origin).requests);
    expect(JSON.stringify(body)).not.toContain("transient-token"); expect(String(readUrl)).not.toContain("transient-token");
  });
  it("does no batch write when Update finds no recognized join slides", async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(jsonResponse(index([page("user-slide")])));
    expect(await writeJoinSlides("deck", "token", "ABC234", origin, undefined, fetcher)).toBe(0);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
  it.each(["read-http", "read-network", "read-json", "write-http", "write-network"])("sanitizes %s errors and never retries uncertain requests", async kind => {
    const fetcher = vi.fn<typeof fetch>();
    const secret = "provider echoed private-deck-id and bearer-secret";
    if (kind === "read-http") fetcher.mockResolvedValueOnce(new Response(secret, { status: 403 }));
    if (kind === "read-network") fetcher.mockRejectedValueOnce(new Error(secret));
    if (kind === "read-json") fetcher.mockResolvedValueOnce(jsonResponse({ title: secret }));
    if (kind.startsWith("write")) {
      fetcher.mockResolvedValueOnce(jsonResponse(index([page(first)])));
      if (kind === "write-http") fetcher.mockResolvedValueOnce(new Response(secret, { status: 409 }));
      else fetcher.mockRejectedValueOnce(new Error(secret));
    }
    const error = await writeJoinSlides("private-deck-id", "bearer-secret", "ABC234", origin, undefined, fetcher)
      .then(() => null, (value: unknown) => value);
    expect(error).toBeInstanceOf(SlidesApiUnavailable);
    // The message names the step and Google's status, for the operator's log,
    // and nothing the provider sent back.
    expect((error as Error).message).toBe({ "read-http": "slides_read_403", "read-network": "slides_api_unavailable",
      "read-json": "slides_read_shape", "write-http": "slides_update_409", "write-network": "slides_api_unavailable" }[kind]);
    expect((error as Error).cause).toBeUndefined();
    expect(String(error)).not.toContain("private-deck-id"); expect(String(error)).not.toContain("bearer-secret");
    expect(fetcher).toHaveBeenCalledTimes(kind.startsWith("write") ? 2 : 1);
  });
});
