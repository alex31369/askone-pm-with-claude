import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Survey } from "@/components/kit";
import { ConsoleSections, activeSection, closeHiddenDialogs } from "@/components/screens/ConsoleSections";

/* Call 3 (owner, `2026-11-07`, design review): the open console was 4,900px at
 * 1280 and 6,149px on a phone, because every closed and draft survey stood
 * fully open, a 1–10 rating was ten bar rows, and Room settings sat under all
 * of it. Three repairs, each pinned here by what it renders. */

const id = "00000000-0000-4000-8000-000000000001";
const choice = (n: number, count: number) => ({ id: `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`, label: `Option ${n}`, position: n, count });
const scores = (counts: number[]) => counts.map((count, index) => ({
  id: `00000000-0000-4000-8000-${String(index + 20).padStart(12, "0")}`, label: String(index + 1), position: index + 1, score: index + 1, count }));

describe("a survey folds to one line on demand", () => {
  const folded = renderToStaticMarkup(createElement(Survey, { id, question: "Which ideas?", mode: "single", status: "closed",
    options: [choice(1, 2), choice(2, 1)], respondents: 3, collapsible: true }, createElement("span", null, "Remove from screens")));

  it("is a closed native disclosure whose line names the kind, the question and the count", () => {
    expect(folded).toMatch(/^<article class="panel survey survey--folded" aria-labelledby="survey-[^"]+"><details class="survey__fold"><summary class="survey__line">/);
    expect(folded).not.toMatch(/<details[^>]*\bopen\b/);
    const line = folded.slice(folded.indexOf("<summary"), folded.indexOf("</summary>"));
    expect(line).toContain("Closed survey");
    expect(line).toMatch(/<h3 class="survey__question" id="survey-[^"]+">Which ideas\?<\/h3>/);
    expect(line).toContain('<span class="survey__line-meta">3 answered</span>');
    expect(line).toContain("lucide-chevron-right");
  });

  it("keeps the results and the caller's controls inside, after the line", () => {
    const body = folded.slice(folded.indexOf("</summary>"));
    expect(body).toContain("survey__result");
    expect(body).toContain("Remove from screens");
  });

  // Review round 1, `2026-11-07`: a draft the host just created or finished
  // editing opened folded, putting Launch behind a second tap.
  it("renders open when asked, and folded otherwise", () => {
    const fresh = renderToStaticMarkup(createElement(Survey, { id, question: "Draft?", mode: "single", status: "draft",
      options: [choice(1, 0)], collapsible: true, open: true }));
    expect(fresh).toContain('<details class="survey__fold" open="">');
  });

  it("names a draft without a count, and leaves an unfolded card as it was", () => {
    const draft = renderToStaticMarkup(createElement(Survey, { id, question: "Draft?", mode: "single", status: "draft",
      options: [choice(1, 0)], collapsible: true }));
    expect(draft).toContain("<summary class=\"survey__line\">");
    expect(draft).toContain("Draft");
    expect(draft).not.toContain("survey__line-meta");
    const open = renderToStaticMarkup(createElement(Survey, { id, question: "Live?", mode: "single", status: "live", options: [choice(1, 0)] }));
    expect(open).not.toContain("<details");
    expect(open).toContain('<div class="survey__head">');
  });
});

describe("a rating's distribution reads across one row", () => {
  const props = { id, question: "How useful?", kind: "rating" as const, mode: "single" as const, status: "closed" as const,
    options: scores([0, 1, 1, 2, 6]), average: 4.2, respondents: 10, ratingMinLabel: "Not useful", ratingMaxLabel: "Very" };

  it("draws a column per score, named for a screen reader with its count and share", () => {
    const html = renderToStaticMarkup(createElement(Survey, props));
    expect(html).toContain('class="survey__scale"');
    expect(html.match(/class="survey__step"/g)).toHaveLength(5);
    expect(html).toContain('aria-label="5: 6 votes, 60%"');
    expect(html).toContain('aria-label="1: 0 votes, 0%"');
    expect(html).toContain('style="height:60%"');
    expect(html).not.toContain("survey__result");
    expect(html).toContain("1 — Not useful");
    expect(html).toContain("5 — Very");
  });

  it("marks the reader's own score in the column and its name", () => {
    const html = renderToStaticMarkup(createElement(Survey, { ...props, mine: [props.options[3].id] }));
    expect(html).toContain('aria-label="4: 2 votes, 20%, your choice"');
    expect(html.match(/survey__step--mine/g)).toHaveLength(1);
  });

  it("keeps rows on the wall and a list to pick from while answering", () => {
    const wall = renderToStaticMarkup(createElement(Survey, { ...props, large: true }));
    expect(wall).not.toContain("survey__scale");
    expect(wall.match(/survey__result/g)).toHaveLength(5);
    const answering = renderToStaticMarkup(createElement(Survey, { ...props, status: "live", respondents: undefined,
      choices: { selected: [], onChange: () => undefined } }));
    expect(answering).not.toContain("survey__scale");
    expect(answering.match(/type="radio"/g)).toHaveLength(5);
  });
});

describe("the console's phone segments", () => {
  const sections = [{ id: "questions" as const, label: "Questions" }, { id: "surveys" as const, label: "Surveys" }, { id: "settings" as const, label: "Settings" }];
  const html = renderToStaticMarkup(createElement(ConsoleSections, { sections, before: createElement("p", null, "status"),
    children: [createElement("div", { key: "q", "data-section": "questions" }), createElement("div", { key: "s", "data-section": "settings" })] }));

  it("renders the first section chosen before any script runs, under what stands above it", () => {
    expect(html).toMatch(/^<div class="console" data-console-section="questions"><p>status<\/p><div class="console__sections">/);
    expect(html).toContain('role="group" aria-label="Console section"');
    expect([...html.matchAll(/<button type="button" class="tab" aria-pressed="(true|false)">([^<]+)<\/button>/g)]
      .map(([, pressed, label]) => `${label}:${pressed}`)).toEqual(["Questions:true", "Surveys:false", "Settings:false"]);
  });

  it("keeps the person's segment across a refresh, and starts a room that changed state on its first", () => {
    const open = sections, closed = [{ id: "report" as const, label: "Report" }, sections[0], sections[2]];
    expect(activeSection(open)).toBe("questions");
    expect(activeSection(open, { key: "questions surveys settings", id: "surveys" })).toBe("surveys");
    // Questions is in both sets; the closed room still starts on its Report.
    expect(activeSection(closed, { key: "questions surveys settings", id: "questions" })).toBe("report");
    expect(activeSection(closed, { key: "report questions settings", id: "questions" })).toBe("questions");
    expect(activeSection([])).toBeUndefined();
  });

  // Review round 1, `2026-11-07`: on Surveys or Settings the Questions
  // section is hidden with its "N waiting" chip, and waiting questions reach
  // no screen until someone looks. The count rides on the segment itself.
  it("puts the waiting count on the Questions segment, named for a screen reader", () => {
    const waiting = renderToStaticMarkup(createElement(ConsoleSections, {
      sections: [{ ...sections[0], waiting: 3 }, sections[1], sections[2]], children: null }));
    expect(waiting).toContain('<button type="button" class="tab" aria-pressed="true" aria-label="Questions, 3 waiting">Questions<span class="chip chip--live">3</span></button>');
    const none = renderToStaticMarkup(createElement(ConsoleSections, {
      sections: [{ ...sections[0], waiting: 0 }, sections[1], sections[2]], children: null }));
    expect(none).toContain('<button type="button" class="tab" aria-pressed="true">Questions</button>');
  });

  // Review round 1: a poll that changes the room's state hides the section
  // under an open confirmation; a modal under a hidden ancestor is not drawn
  // and leaves the page inert.
  it("closes a dialog whose section the switch hid, and leaves one on screen open", () => {
    const dialog = (display: string) => {
      const section = { display };
      return { section, closed: false, closest: () => section, close() { this.closed = true; } };
    };
    const hidden = dialog("none"), shown = dialog("flex");
    const root = { querySelectorAll: (selector: string) => {
      expect(selector).toBe("[data-section] dialog[open]");
      return [hidden, shown];
    } } as unknown as ParentNode;
    const original = globalThis.getComputedStyle;
    globalThis.getComputedStyle = ((element: { display: string }) => ({ display: element.display })) as unknown as typeof getComputedStyle;
    try { closeHiddenDialogs(root); } finally { globalThis.getComputedStyle = original; }
    expect(hidden.closed).toBe(true);
    expect(shown.closed).toBe(false);
  });

  it("offers no segments when there is one section", () => {
    const one = renderToStaticMarkup(createElement(ConsoleSections, { sections: [sections[2]], children: null }));
    expect(one).toBe('<div class="console" data-console-section="settings"></div>');
  });

  it("shows only the chosen section at the phone layout, and every section wider", () => {
    const kit = readFileSync(new URL("../../design/kit.css", import.meta.url), "utf8");
    expect(kit).toMatch(/\.console \{ display: contents; \}/);
    expect(kit).toMatch(/\.console__sections \{ display: none; \}/);
    const phone = kit.slice(kit.indexOf("@media (max-width: 720px)"));
    expect(phone).toMatch(/\.console\[data-console-section\] > \[data-section\] \{ display: none; \}/);
    for (const id of ["questions", "surveys", "report", "settings"]) {
      expect(phone).toContain(`.console[data-console-section="${id}"] > [data-section="${id}"]`);
    }
  });
});
