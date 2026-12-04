import type { ReactNode } from "react";
import { Check as Tick, ChevronRight } from "lucide-react";
import { Chip } from "./primitives";
import { Icon } from "./Icon";
import { Meter } from "./Meter";
import { WordCloud } from "./WordCloud";

/** The phone hides exact votes. Rounding must not tell that reader nobody
 *  chose an option, or everybody did, when neither is true. */
function share(count: number, respondents: number) {
  const percent = respondents > 0 ? count / respondents * 100 : 0;
  const label = percent > 0 && percent < 1 ? "<1%"
    : percent > 99 && percent < 100 ? ">99%" : `${Math.round(percent)}%`;
  const name = label === "<1%" ? "less than 1%" : label === ">99%" ? "more than 99%" : label;
  return { percent, label, name };
}

/** A panel for one question and its choices. The caller decides whether counts
 * exist; this primitive never manufactures totals for a private survey.
 *
 * `collapsible` folds the card to one line — its kind, its question and, once
 * it has results, how many answered — that opens on demand (owner,
 * `2026-11-07`, design review call 3: the console was one 4,900px page because
 * every closed and draft survey stood fully open under the questions). The
 * line is a native `<details>`, so it needs no script, and a refresh of the
 * page around it leaves it as the host left it. */
export function Survey({ id, headingId, question, kind = "choice", mode, status, options, respondents, words = [], average, ratingMinLabel, ratingMaxLabel, correctOptionId, mine = [], choices, large, collapsible, open, children }: {
  id: string;
  /** Distinguishes a read-only rendition beside the same survey's controls. */
  headingId?: string;
  question: string;
  kind?: "choice" | "rating" | "word_cloud";
  mode: "single" | "multiple" | null;
  status: "draft" | "live" | "closed";
  options: { id: string; label: string; position: number; count?: number; score?: number }[];
  respondents?: number;
  words?: { word: string; count: number }[];
  average?: number | null;
  ratingMinLabel?: string | null;
  ratingMaxLabel?: string | null;
  correctOptionId?: string | null;
  mine?: string[];
  choices?: { selected: string[]; disabled?: boolean; onChange: (id: string) => void };
  large?: boolean;
  collapsible?: boolean;
  /** Renders a folded card open; the host can still fold it. */
  open?: boolean;
  children?: ReactNode;
}) {
  const heading = headingId ?? `survey-${id}`;
  const hasResults = status !== "draft" && respondents !== undefined;
  const hasVisibleCloud = kind === "word_cloud" && hasResults && words.length > 0;
  const hasSummary = hasResults && (kind !== "word_cloud" || hasVisibleCloud);
  const maximum = kind === "rating" ? Math.max(...options.map(option => option.score ?? 0)) : 0;
  const correct = options.find(option => option.id === correctOptionId);
  const ratingAverage = hasResults && kind === "rating"
    ? <Meter label="Average" value={<>{average == null ? "—" : average.toFixed(1)} <small>of {maximum}</small></>} />
    : null;
  const summary = hasSummary
    ? `${respondents} ${kind === "word_cloud" ? `visible ${respondents === 1 ? "response" : "responses"}` : "answered"}`
    : null;
  const chip = <Chip tone={status === "live" ? "live" : undefined}>{status === "live" ? "Live survey" : status === "draft" ? "Draft" : "Closed survey"}{kind === "word_cloud" ? " · Word cloud" : kind === "rating" ? " · Rating" : correctOptionId ? " · Quiz" : ""}</Chip>;
  // A rating's distribution reads across, as the scale does: one row of
  // columns, not five or ten bar rows (call 3). The wall keeps its rows at the
  // back-of-the-hall size, and a participant answering still picks from a list.
  const scale = kind === "rating" && !choices && !large;
  const body = <>
    {large && ratingAverage && <div className="survey__rating-average">{ratingAverage}</div>}
    {scale ? <div className="survey__options">
      <div className="survey__scale">
        {options.map(option => {
          const counted = hasResults && option.count !== undefined;
          const chosen = mine.includes(option.id);
          const { percent, label, name } = share(option.count ?? 0, respondents ?? 0);
          return <div className={`survey__step${chosen ? " survey__step--mine" : ""}`} key={option.id} role={counted ? "img" : undefined}
            aria-label={counted ? `${option.score}: ${option.count} ${option.count === 1 ? "vote" : "votes"}, ${name}${chosen ? ", your choice" : ""}` : undefined}>
            {counted && <span className="survey__step-share" aria-hidden>{label}</span>}
            {counted && <span className="survey__step-track" aria-hidden><i className="survey__step-fill" style={{ height: `${percent}%` }} /></span>}
            <span className="survey__step-score" aria-hidden={counted || undefined}>{option.score}{chosen && <>
              {" "}<Icon glyph={Tick} size={12} />{!counted && <span className="visually-hidden">your choice</span>}</>}</span>
          </div>;
        })}
      </div>
      {(ratingMinLabel || ratingMaxLabel) && <div className="survey__scale-ends">
        <span>{ratingMinLabel ? `1 — ${ratingMinLabel}` : ""}</span>
        <span>{ratingMaxLabel ? `${maximum} — ${ratingMaxLabel}` : ""}</span>
      </div>}
    </div> : <div className="survey__options" role={choices ? "group" : undefined} aria-labelledby={choices ? heading : undefined}>
      {hasVisibleCloud && <WordCloud words={words} />}
      {options.map((option) => {
        const chosen = mine.includes(option.id);
        const label = kind === "rating" ? String(option.score) + (option.score === 1 && ratingMinLabel ? ` — ${ratingMinLabel}` : option.score === maximum && ratingMaxLabel ? ` — ${ratingMaxLabel}` : "") : option.label;
        const counted = hasResults && option.count !== undefined;
        const { percent, label: percentLabel, name: percentName } = share(option.count ?? 0, respondents ?? 0);
        return <div className="survey__option" key={option.id}>
          {choices ? <label className={`check survey__choice${mode === "single" ? " check--radio" : ""}`}>
            <input type={mode === "single" ? "radio" : "checkbox"} name={`survey-${id}-option`} value={option.id}
              checked={choices.selected.includes(option.id)} disabled={choices.disabled} onChange={() => choices.onChange(option.id)} />
            <span className="check__box" aria-hidden><Icon glyph={Tick} size={12} /></span>
            <span className="check__label">{label}</span>
          </label> : <div className="survey__label">
            <span>{label}</span>
            {option.id === correctOptionId && <span className="survey__mine"><Icon glyph={Tick} size={14} /> Correct answer</span>}
            {chosen && <span className="survey__mine"><Icon glyph={Tick} size={14} /> Your choice</span>}
          </div>}
          {counted && <div className="survey__result" role="img" aria-label={`${option.count} ${option.count === 1 ? "vote" : "votes"}, ${percentName}`}>
            <div className="meter__track survey__bar" aria-hidden>
              <i className="meter__fill" style={{ width: `${percent}%` }} />
            </div>
            <span className="survey__count" aria-hidden><span className="survey__votes">{option.count} · </span>{percentLabel}</span>
          </div>}
        </div>;
      })}
    </div>}
    {(hasSummary || children) && <div className="survey__foot">
      {!large && ratingAverage}
      {summary && <p className="survey__summary">{summary}{mode === "multiple" ? " · Percentages are of respondents" : ""}</p>}
      {hasResults && correct?.count !== undefined && <p className="survey__summary">{correct.count} of {respondents} chose the correct answer</p>}
      {children}
    </div>}
  </>;
  if (collapsible) return <article className="panel survey survey--folded" aria-labelledby={heading}>
    <details className="survey__fold" open={open}>
      <summary className="survey__line">
        <Icon glyph={ChevronRight} />
        {chip}
        <h3 className="survey__question" id={heading}>{question}</h3>
        {summary && <span className="survey__line-meta">{summary}</span>}
      </summary>
      <div className="survey__body">{body}</div>
    </details>
  </article>;
  return <article className={`panel survey${large ? " survey--large" : ""}`} aria-labelledby={heading}>
    <div className="survey__body">
      <div className="survey__head">
        {chip}
        <h3 className="survey__question" id={heading}>{question}</h3>
      </div>
      {body}
    </div>
  </article>;
}
