/** Plain-text CSV, including protection against spreadsheet formula execution. */
export type ExportQuestion = {
  body: string; answer_body: string | null; answered_at: string | null;
  display_name: string | null; status: string; vote_count: number; pinned: boolean; created_at: string;
};
export const CSV_HEADER = "Question,Answer,Answered at,Display name,Status,Votes,Pinned,Asked at\r\n";
export function csvCell(value: string | number | boolean | null): string {
  let text = String(value ?? "");
  if (/^[\s\u0000-\u001f]*[=+@-]/.test(text) || /^[\t\r\n]/.test(text)) text = "'" + text;
  return '"' + text.replaceAll('"', '""') + '"';
}
export function csvRow(q: ExportQuestion): string {
  return [q.body, q.answer_body, q.answered_at, q.display_name, q.status, q.vote_count, q.pinned, q.created_at].map(csvCell).join(",") + "\r\n";
}
export function qaCsv(questions: ExportQuestion[]): string { return CSV_HEADER + questions.map(csvRow).join(""); }

export type ExportSurveyOption = {
  position: number; question: string; status: string; mode: string | null;
  resultsPublic: boolean; option: string; count: number; respondents: number;
  kind: string; score: number | null; correct: boolean | null; average: number | null;
  lowLabel?: string | null; highLabel?: string | null;
  response?: string | null;
};
export const SURVEYS_CSV_HEADER = "Survey position,Question,Status,Mode,Results public,Option,Count,Respondents,Kind,Score,Correct,Average,Low end label,High end label,Response\r\n";
export function surveyCsvRow(survey: ExportSurveyOption): string {
  return [survey.position, survey.question, survey.status, survey.mode,
    survey.resultsPublic, survey.option, survey.count, survey.respondents, survey.kind, survey.score, survey.correct, survey.average,
    survey.lowLabel ?? null, survey.highLabel ?? null, survey.response ?? null].map(csvCell).join(",") + "\r\n";
}
