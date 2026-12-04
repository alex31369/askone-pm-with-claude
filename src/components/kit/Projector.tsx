import type { CSSProperties, ReactNode } from "react";
import { MessageSquareText } from "lucide-react";
import { Icon } from "./Icon";

/** `.projector` — the room read from the back of the hall. The one surface
 *  nobody touches: no controls, no hover, nothing that reacts to a pointer.
 *  The rank keeps its gutter and the count keeps its column, so a question
 *  that overtakes another visibly moves. */
export function Projector({ ended = false, children }: { ended?: boolean; children: ReactNode }) {
  return <div className={ended ? "projector projector--ended" : "projector"} data-theme="dark">{children}</div>;
}

/** A closed room's wall says so in its main column, at a size the back row
 *  reads, before anything else under the name (owner, `2026-11-07`, design
 *  review call 2): a closed wall used to look exactly like an open one, with
 *  "This room is closed" at 13px in the side column. */
export function ProjectorEnded({ children }: { children: ReactNode }) {
  return <div className="projector__ended">
    <p className="projector__ended-title">This Q&amp;A has ended</p>
    <p className="projector__ended-lede">{children}</p>
  </div>;
}

export function ProjectorMain({ children }: { children: ReactNode }) {
  return <main className="projector__main">{children}</main>;
}

export function ProjectorTitle({ children }: { children: ReactNode }) {
  return <h1 className="projector__title">{children}</h1>;
}

/** The ranked list. Its head names the one column a number alone cannot
 *  explain from the back of a hall: the count is votes (design review
 *  `2026-11-06`, "the wall's vote counts have no label"). It takes the rows'
 *  own grid, so the word sits over the column at every width. */
export function ProjectorList({ children }: { children: ReactNode }) {
  return <div className="projector__list">
    <div className="projector__colhead"><span /><span /><span className="projector__votes-label">Votes</span></div>
    {children}
  </div>;
}

/** `.projector__note` — what the main column says when it has no questions to
 *  rank. It exists because the empty state used to borrow `ProjectorQuestion`,
 *  which gave a sentence reading *the queue is empty* the rank `01` and a vote
 *  count of `0`: a wall behind a speaker showing one numbered item while
 *  stating there are none, and a count nobody cast. Legibility was the reason
 *  for borrowing it — 36px carries to the back row where body text does not —
 *  so the note keeps the size and drops the two columns that made a claim.
 *  (`2026-09-17`, found by reading the sweep, not by an assertion.) */
export function ProjectorNote({ children }: { children: ReactNode }) {
  return <p className="projector__note">{children}</p>;
}

/** The open wall before anything reaches it: one instruction at a size the
 *  back row reads, telling the host the wall will change and the room where
 *  to look (owner, `2026-10-01`). Display typography, never a question's
 *  chrome: no rank gutter, no vote column. */
export function ProjectorEmpty({ title, children, cue }: { title: string; children: ReactNode; cue?: ReactNode }) {
  return <div className="projector__empty">
    <p className="projector__empty-title">{title}</p>
    <p className="projector__empty-lede">{children}</p>
    {cue && <p className="projector__empty-cue">{cue}</p>}
  </div>;
}

/** The wall's footer, pinned to the bottom of the main column: our own
 *  offer on an unbranded room, and a note on the right. It used to sit right
 *  under the room's name whenever the queue was empty (L2). */
export function ProjectorBase({ children, note }: { children?: ReactNode; note?: ReactNode }) {
  return <div className="projector__base"><span>{children}</span>{note && <span>{note}</span>}</div>;
}

export function ProjectorQuestion({
  rank,
  text,
  by,
  votes,
  answer,
  answered,
}: {
  rank: ReactNode;
  text: string;
  by?: ReactNode;
  votes: number;
  answer?: string | null;
  answered: boolean;
}) {
  return (
    <article className={answered ? "projector__q projector__q--answered" : "projector__q"}>
      <span className="projector__rank">{rank}</span>
      <p className="projector__text">
        {text}
        {by && <span className="projector__by">{by}</span>}
      </p>
      <span className="projector__votes">{votes}</span>
      {answer && <div className={`projector__comment projector__comment--${answered ? "answered" : "open"}`}>
        <span className="projector__comment-label"><Icon glyph={MessageSquareText} size={14} /> From the host</span>
        <p>{answer}</p>
      </div>}
    </article>
  );
}

export function ProjectorSide({ children }: { children: ReactNode }) {
  return <aside className="projector__side">{children}</aside>;
}

export function ProjectorFoot({ children }: { children: ReactNode }) {
  return <p className="projector__foot">{children}</p>;
}

/** `.projector__url` — the room's address, inside a foot that uppercases
 *  everything else in it. The foot's other two lines are phrases about the
 *  room's state and want the label treatment; a URL is not prose, and this one
 *  was being painted on a wall as `LOCALHOST:3101/R/XF74FB`. Next's routes are
 *  case-sensitive — `/Pricing` answers `404` on this very build — so the one
 *  line on the projector telling the back row *where to go* was an address that
 *  does not resolve when typed. Scanning still worked, which is why it survived
 *  every suite and both earlier sweeps. (`2026-09-17`, reading the stage D
 *  sweep at 1920.) */
export function ProjectorUrl({ children }: { children: string }) {
  // The wall's address step, down to what fits its column on one line
  // (`kit.css`, `.projector__url`): a 0.6em budget per character.
  return <span className="projector__url" style={{ "--address-ems": (children.length * 0.6).toFixed(2) } as CSSProperties}>{children}</span>;
}
