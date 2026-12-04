import { ChevronRight } from "lucide-react";
import { useId, type ComponentProps, type ReactNode } from "react";
import { Icon } from "./Icon";

/** A vertical list of named, explained choices — one picked at a time.
 *
 *  `TabsChoice` is the same job in one line of segments, and it is the right
 *  control when the options need no explanation (Light / Dark, Moderate /
 *  Audience view). Moderation is not that: "None", "Manual" and "AI" are three
 *  words that tell a host nothing about what happens to their audience's
 *  questions, and the host chooses once, at the moment a room is made, with no
 *  way to try one and see. So the sentence is the control, not a footnote
 *  beside it (owner, `2026-09-21`: three options, each explained, with the
 *  detail behind a disclosure a thumb can open).
 *
 *  Buttons in a `role="group"`, with `aria-pressed` — deliberately not
 *  `role="radio"`. A radio group owes the reader a roving-tabindex arrow-key
 *  contract, and this repo already has one keyboard contract for a local
 *  choice, in `TabsChoice`, which these match: Tab reaches every option, Space
 *  or Enter picks one. A second contract for the same job is a second thing to
 *  get wrong.
 *
 *  The hint sits inside the button, so tapping the sentence picks the option —
 *  the sentence is the control, not a caption beside it — but the button is
 *  *named* by its title and only *described* by its hint. Both attributes are
 *  needed and the reason is easy to get wrong: an accessible name is computed
 *  from the element's whole subtree, so `aria-describedby` alone leaves the
 *  sentence in the name as well as the description, and each option ends up
 *  named by a paragraph. That is what a screen-reader user hears on every pass
 *  through the group, and what every `getByRole("button", { name })` in the
 *  suite would have to spell out in full. `aria-labelledby` on the title is
 *  what actually shortens it. The badge stays inside the title, because
 *  "Recommended" is one word and is part of what the option *is*. */
export function Choices({ label, children }: { label: string; children: ReactNode }) {
  return <div className="choices" role="group" aria-label={label}>{children}</div>;
}

export function Choice({ selected, title, hint, badge, more, ...rest }: ComponentProps<"button"> & {
  selected: boolean;
  title: string;
  hint: string;
  /** One word beside the title — "Recommended". Never a sentence. */
  badge?: string;
  /** A `ChoiceMore` disclosure, rendered *outside* the button: `<details>`
   *  inside a `<button>` is invalid and its summary is unclickable. */
  more?: ReactNode;
}) {
  const id = useId();
  return <div className={selected ? "choice choice--on" : "choice"}>
    <button type="button" className="choice__pick" aria-pressed={selected}
      aria-labelledby={`${id}-title`} aria-describedby={`${id}-hint`} {...rest}>
      <span className="choice__mark" aria-hidden="true" />
      <span className="choice__body">
        <span className="choice__title" id={`${id}-title`}>{title}{badge && <span className="choice__badge">{badge}</span>}</span>
        <span className="choice__hint" id={`${id}-hint`}>{hint}</span>
      </span>
    </button>
    {more}
  </div>;
}

/** The `(i)`, as a native disclosure rather than a tooltip. A tooltip is a
 *  hover affordance with no touch equivalent, and the owner asked for this to
 *  work on a phone; `<details>` is tappable, keyboard reachable, announced, and
 *  needs no positioning. Same idiom as `PanelDisclosure`, one size down. */
export function ChoiceMore({ title, children }: { title: string; children: ReactNode }) {
  return <details className="choice__more">
    <summary className="choice__more-head"><Icon glyph={ChevronRight} />{title}</summary>
    <div className="choice__more-body">{children}</div>
  </details>;
}

/** Explained form choices keep native radio grouping and arrow keys. */
export function RadioChoices({ legend, children }: { legend: string; children: ReactNode }) {
  return <fieldset className="choices choices--radio"><legend className="label">{legend}</legend>{children}</fieldset>;
}
export function RadioChoice({ title, hint, checked, ...rest }: Omit<ComponentProps<"input">, "type"> & { title: string; hint: string }) {
  const id = useId();
  return <label className={checked ? "choice choice--on" : "choice"}><span className="choice__pick">
    <input type="radio" className="choice__radio" checked={checked} aria-labelledby={`${id}-title`} aria-describedby={`${id}-hint`} {...rest} />
    <span className="choice__body"><span className="choice__title" id={`${id}-title`}>{title}</span><span className="choice__hint" id={`${id}-hint`}>{hint}</span></span>
  </span></label>;
}
