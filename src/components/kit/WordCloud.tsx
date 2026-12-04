import type { CSSProperties } from "react";

/** Five discrete, semantic tiers; a set of singleton words stays uniform. */
export function cloudWeight(count: number, maximum: number) {
  if (maximum <= 1) return "base";
  const ratio = count / maximum;
  return ratio <= .2 ? "base" : ratio <= .4 ? "small" : ratio <= .6 ? "medium" : ratio <= .8 ? "large" : "largest";
}

export function WordCloud({ words }: { words: { word: string; count: number }[] }) {
  const maximum = Math.max(1, ...words.map(word => word.count));
  if (!words.length) return <p className="survey__summary">No visible responses yet.</p>;
  return <ul className="survey__cloud" aria-label="Word cloud">
    {words.map(({ word, count }) => <li key={word} className={`survey__word survey__word--${cloudWeight(count, maximum)}${longestWordBudget(word) > 12 ? " survey__word--wide" : ""}`}
      style={{ "--cloud-word-budget": longestWordBudget(word) } as CSSProperties}>
      <span className="survey__word-label"><span className="survey__word-text"><span>{word}</span></span><span className="survey__word-count" aria-label={`${count} ${count === 1 ? "response" : "responses"}`}>{count}</span></span>
      <span className="meter__track survey__word-bar" aria-hidden><i className="meter__fill" style={{ width: `${count / maximum * 100}%` }} /></span>
    </li>)}
  </ul>;
}
/** A conservative width budget in em, not `ch` (Figtree is proportional).
 * ASCII advances in the bundled 400–600 faces are all below 1em. Reserve
 * 2em for other code points, including fallback emoji, without splitting them.
 * CSS owns fitting; this hint lets only a long response take the whole row. */
function longestWordBudget(text: string) {
  return Math.max(1, ...text.split(/\s+/u).map(word => Array.from(word)
    .reduce((width, character) => width + (character.codePointAt(0)! < 128 ? 1 : 2), 0)));
}
