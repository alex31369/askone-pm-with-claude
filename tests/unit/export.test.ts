import { describe, expect, it } from "vitest";
import { csvCell, qaCsv, surveyCsvRow, SURVEYS_CSV_HEADER } from "@/lib/export";
describe("Q&A CSV", () => {
  it("neutralizes spreadsheet formulas including leading whitespace", () => {
    for (const value of ["=1+1", "+SUM(A1)", " -cmd", "@SUM(A1)", "\t=1", "\n=1"]) expect(csvCell(value).startsWith('"\'')).toBe(true);
  });
  it("preserves commas, quotation marks, newlines and plain markup as text", () => {
    const result = qaCsv([{ body: 'Hello, "world"\n<script>x</script>', answer_body: "<b>Plain answer</b>", answered_at: "2026-09-19", display_name: null, status: "answered", vote_count: 1, pinned: false, created_at: "2026-09-15" }]);
    expect(result).toContain('"Hello, ""world""\n<script>x</script>"');
    expect(result).toContain('"<b>Plain answer</b>","2026-09-19"');
    expect(result).toContain('"answered","1","false"');
  });
});

describe("surveys CSV", () => {
  const row = { position: 3, question: "Which topic?", status: "closed", mode: "multiple", resultsPublic: false, option: "Design", count: 2, respondents: 3,
    kind: "choice", score: null, correct: null, average: null };
  it("exports one aggregate option row with the required columns, even when results are private", () => {
    expect(SURVEYS_CSV_HEADER.trim().split(",")).toHaveLength(15);
    expect(surveyCsvRow(row)).toBe('"3","Which topic?","closed","multiple","false","Design","2","3","choice","","","","","",""\r\n');
  });
  it("quotes commas, double quotes, newlines and markup in both user-controlled columns", () => {
    expect(surveyCsvRow({ ...row, question: 'Question, "quoted"\n<script>x</script>', option: 'Option, "quoted"\nsecond line' })).toBe(
      '"3","Question, ""quoted""\n<script>x</script>","closed","multiple","false","Option, ""quoted""\nsecond line","2","3","choice","","","","","",""\r\n',
    );
  });
  it.each(["=SUM(A1:A2)", "+1", " -cmd", "@SUM(A1)", "\tformula", "\n=1"])("neutralizes the formula prefix %j in the question and option", value => {
    const csv = surveyCsvRow({ ...row, question: value, option: value });
    expect(csv.split(csvCell(value))).toHaveLength(3);
    expect(csvCell(value)).toMatch(/^"'/);
  });
});
