import "server-only";
import { buildJoinSlideRequests, presentationIndex, SLIDES_READ_FIELDS } from "./google-slides-requests";

/** All provider errors deliberately discard response bodies: a Google error
 * can echo a presentation id or credential. No retries of uncertain writes. */
export class SlidesApiUnavailable extends Error {}
export async function writeJoinSlides(presentationId: string, accessToken: string, code: string, origin: string, insertId?: string, fetcher: typeof fetch = fetch): Promise<number> {
  const endpoint = new URL(`https://slides.googleapis.com/v1/presentations/${encodeURIComponent(presentationId)}`);
  endpoint.searchParams.set("fields", SLIDES_READ_FIELDS);
  const headers = { authorization: `Bearer ${accessToken}` };
  try {
    const response = await fetcher(endpoint, { headers, cache: "no-store", redirect: "error", signal: AbortSignal.timeout(10_000) });
    if (!response.ok) throw new SlidesApiUnavailable(`slides_read_${response.status}`);
    const index = presentationIndex.parse(await response.json());
    const { requests, count } = buildJoinSlideRequests(index, code, origin, insertId);
    if (!requests.length) return 0;
    // A concurrent editor change refuses the whole batch. A lost response can
    // safely be retried: insertion uses the same deterministic page/object ids.
    const update = await fetcher(`https://slides.googleapis.com/v1/presentations/${encodeURIComponent(presentationId)}:batchUpdate`, {
      method: "POST", headers: { ...headers, "content-type": "application/json" }, cache: "no-store", redirect: "error", signal: AbortSignal.timeout(15_000),
      body: JSON.stringify({ requests, writeControl: { requiredRevisionId: index.revisionId } }),
    });
    if (!update.ok) throw new SlidesApiUnavailable(`slides_update_${update.status}`);
    return count;
  } catch (error) {
    // The message names only the step and Google's status code, so an operator
    // can tell a refused grant (403) from a concurrent edit (400) from a timeout.
    if (error instanceof SlidesApiUnavailable) throw error;
    const name = error instanceof Error ? error.name : "";
    throw new SlidesApiUnavailable(name === "TimeoutError" ? "slides_timeout" : name === "ZodError" ? "slides_read_shape" : "slides_api_unavailable");
  }
}
