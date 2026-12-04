import { randomUUID } from "node:crypto";
import { expect, type Page } from "@playwright/test";
import { rpc } from "./seeded";

export async function createCloud(roomId: string, question = "One word you are taking away?", resultsPublic = true) {
  const [survey] = await rpc("create_survey", { p_room_id: roomId, p_question: question, p_kind: "word_cloud", p_mode: null,
    p_options: [], p_results_public: resultsPublic, p_request_id: randomUUID() });
  await rpc("launch_survey", { p_room_id: roomId, p_survey_id: survey.id });
  return String(survey.id);
}
export async function cloudResponses(roomId: string, surveyId: string, words: string[]) {
  const actors: string[] = [];
  for (const text of words) {
    const [actor] = await rpc("join_room", { p_room_id: roomId, p_token_hash: randomUUID().replaceAll("-", "").repeat(2) });
    await rpc("answer_word_cloud", { p_survey_id: surveyId, p_participant_id: actor.id, p_text: text });
    actors.push(String(actor.id));
  }
  return actors;
}
export async function expectCloudGeometry(page: Page, wordCount: number) {
  await expect(page.locator(".survey__word")).toHaveCount(wordCount);
  await page.evaluate(() => document.fonts.ready);
  await expect.poll(() => page.evaluate(() => {
    const errors: string[] = [];
    if (document.documentElement.scrollWidth !== document.documentElement.clientWidth) errors.push("page overflows");
    for (const cloud of document.querySelectorAll<HTMLElement>(".survey__cloud")) {
      const outer = cloud.getBoundingClientRect();
      for (const word of cloud.querySelectorAll<HTMLElement>(".survey__word")) {
        const rect = word.getBoundingClientRect();
        if (rect.left < outer.left - 1 || rect.right > outer.right + 1 || word.scrollWidth > word.clientWidth + 1) errors.push("cloud word overflows");
        const text = word.querySelector("span")!;
        const range = document.createRange(); range.selectNodeContents(text);
        for (const line of range.getClientRects()) if (line.right > outer.right + 1 || line.left < outer.left - 1) errors.push("cloud text escapes");
        const label = word.querySelector(".survey__word-text > span")!;
        const node = label.firstChild!;
        for (const match of (node.textContent ?? "").matchAll(/\S+/gu)) {
          const token = document.createRange();
          token.setStart(node, match.index); token.setEnd(node, match.index + match[0].length);
          const lines = [...token.getClientRects()];
          if (new Set(lines.map(line => Math.round(line.top))).size > 1) errors.push("cloud splits a word");
        }
        const track = word.querySelector<HTMLElement>(".survey__word-bar"), fill = track?.querySelector<HTMLElement>(".meter__fill");
        if (!track || !fill) errors.push("cloud word has no proportional bar");
        else {
          const trackRect = track.getBoundingClientRect(), fillRect = fill.getBoundingClientRect();
          if (trackRect.width <= 0 || fillRect.width <= 0) errors.push("cloud bar is empty");
          if (fillRect.width > trackRect.width + 1) errors.push("cloud bar exceeds its track");
        }
      }
    }
    return errors;
  })).toEqual([]);
}
