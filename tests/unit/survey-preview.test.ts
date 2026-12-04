import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { audienceSurveys, memberSurvey, unansweredSurvey } from "@/lib/surveys";
import { SurveyPreview } from "@/components/screens/SurveyPreview";
import { SURVEY_SPECIMENS } from "@/lib/survey-specimens";
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12,"0")}`;
function member(n: number, overrides = {}) {
  return memberSurvey.parse({ id:id(n),question:"<img src=x onerror=alert(1)>",kind:"choice",mode:"single",status:"live",
    resultsPublic:false,position:n,respondents:5,correctOptionId:id(11),options:[
      { id:id(10),label:"<b>First</b>",position:1,count:2 },{ id:id(11),label:"Second",position:2,count:3 },
    ],launchedAt:`2026-09-20T12:00:00.00000${n}+00:00`,closedAt:null,...overrides });
}
describe("unanswered survey projection and shared renderer", () => {
  it("strips counts, keys and member fields from a private/live projection and keeps all controls inert", () => {
    const dto=unansweredSurvey(member(1))!;
    expect(dto.disclosure).toEqual({ state:"private" });
    expect(JSON.stringify(dto)).not.toMatch(/count|respondents|correctOptionId|position":1,"count|launchedAt/);
    const html=renderToStaticMarkup(createElement(SurveyPreview,{ survey:dto }));
    expect(html).toContain("Waiting for answers"); expect(html).toContain("&lt;img"); expect(html).not.toContain("<img");
    expect(html.match(/<input[^>]*disabled=""/g)).toHaveLength(2);
    expect(html.match(/<button[^>]*disabled=""/g)).toHaveLength(1);
  });
  it("withholds live revealed aggregates and shows closed revealed results and the answer key", () => {
    expect(unansweredSurvey(member(1,{ resultsPublic:true }))?.disclosure).toEqual({ state:"withheld" });
    const closed=unansweredSurvey(member(1,{ resultsPublic:true,status:"closed",closedAt:"2026-09-20T13:00:00Z" }))!;
    expect(closed.disclosure.state).toBe("visible");
    const html=renderToStaticMarkup(createElement(SurveyPreview,{ survey:closed }));
    expect(html).toContain("Correct answer"); expect(html).toContain("5 answered"); expect(html).not.toContain("<button");
  });
  it("uses immutable microsecond launch order and the latest close batch including private closes", () => {
    const a=member(2), b=member(1);
    expect(audienceSurveys([a,b],"open").map(s=>s.id)).toEqual([b.id,a.id]);
    expect(audienceSurveys([a,b],"prepared")).toEqual([]);
    expect(unansweredSurvey(member(1,{status:"draft"}))).toBeNull();
    const old=member(1,{status:"closed",resultsPublic:true,closedAt:"2026-09-20T13:00:00Z"});
    const latest=member(2,{status:"closed",resultsPublic:false,closedAt:"2026-09-20T14:00:00Z"});
    expect(audienceSurveys([old,latest],"open")).toEqual([]);
    expect(audienceSurveys([old,{...latest,resultsPublic:true,closedAt:old.closedAt}],"closed")).toHaveLength(2);
  });
  it("draws one choice chart and one word cloud with the kit", () => {
    expect(SURVEY_SPECIMENS.map(survey=>survey.kind)).toEqual(["choice", "word_cloud"]);
    const html=SURVEY_SPECIMENS.map(survey=>renderToStaticMarkup(createElement(SurveyPreview,{survey}))).join("");
    expect(html.match(/<article/g)).toHaveLength(2);
    expect(html).toContain("What would help you take the next step?");
    expect(html).toContain("A guided walkthrough"); expect(html).toContain("Practical examples");
    expect(html).not.toContain("Average");
    expect(html).toContain('class="survey__result"'); expect(html).toContain('class="survey__cloud');
    expect(html).not.toContain("<button");
  });
});
