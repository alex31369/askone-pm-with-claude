"use client";

import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Chip, TabChoice, TabsChoice } from "@/components/kit";

/** `waiting` puts the count of questions waiting for a moderator on the
 *  segment itself, so it shows whichever section is on screen (review round
 *  1, `2026-11-07`: on Surveys or Settings the Questions section is hidden,
 *  and with it the "N waiting" chip, while waiting questions reach no screen
 *  until someone looks). */
export type ConsoleSection = { id: "questions" | "surveys" | "report" | "settings"; label: string; waiting?: number };
type Choice = { key: string; id: ConsoleSection["id"] };

const sectionsKey = (sections: ConsoleSection[]) => sections.map(section => section.id).join(" ");

/** The segment on screen: the person's choice while the room keeps the same
 *  sections, and the first section once they change. A room that closes under
 *  an open console (the console polls) trades Surveys for its Report and
 *  starts on the Report, as a reload of the closed room would; a refresh that
 *  changes nothing leaves the choice alone. */
export function activeSection(sections: ConsoleSection[], chosen?: Choice) {
  return chosen && chosen.key === sectionsKey(sections) && sections.some(section => section.id === chosen.id)
    ? chosen.id : sections[0]?.id;
}

/** On a phone the member console shows one section at a time (owner,
 *  `2026-11-07`, design review call 3): at 390px the open console was 6,149px
 *  tall, and a moderator scrolled past every survey to reach a setting.
 *
 *  `before` stands above the segments and every child without a
 *  `data-section` stands wherever it is; each `data-section` child is one
 *  segment. The segments show only at the phone layout (`kit.css`,
 *  `.console__sections`); wider, `.console` adds no box and every section
 *  stands as it always did. The server renders the first section chosen, so
 *  the page is right before any script runs. Choosing Settings also opens its
 *  disclosure, because a segment that showed a closed summary would ask for a
 *  second tap to reach what it named. */
export function ConsoleSections({ sections, before, children }: {
  sections: ConsoleSection[]; before?: ReactNode; children: ReactNode;
}) {
  const [chosen, setChosen] = useState<Choice>();
  const active = activeSection(sections, chosen);
  const root = useRef<HTMLDivElement>(null);
  // A poll that changes the room's state can hide the section under an open
  // confirmation. A modal dialog under a hidden ancestor is not drawn, yet it
  // keeps the page inert, so the phone looks frozen (review round 1). Close
  // what the switch just hid; a section still on screen keeps its dialog.
  useLayoutEffect(() => { closeHiddenDialogs(root.current); }, [active]);
  function choose(id: ConsoleSection["id"]) {
    setChosen({ key: sectionsKey(sections), id });
    if (id !== "settings") return;
    const details = root.current?.querySelector<HTMLDetailsElement>('[data-section="settings"] details');
    if (details) details.open = true;
  }
  return <div className="console" data-console-section={active} ref={root}>
    {before}
    {sections.length > 1 && <div className="console__sections">
      <TabsChoice label="Console section">
        {sections.map(section => <TabChoice key={section.id} selected={active === section.id}
          aria-label={section.waiting ? `${section.label}, ${section.waiting} waiting` : undefined}
          onClick={() => choose(section.id)}>{section.label}{section.waiting ? <Chip tone="live">{section.waiting}</Chip> : null}</TabChoice>)}
      </TabsChoice>
    </div>}
    {children}
  </div>;
}

/** Closes every open dialog inside a section the layout hides. */
export function closeHiddenDialogs(root: ParentNode | null) {
  root?.querySelectorAll<HTMLDialogElement>("[data-section] dialog[open]").forEach(dialog => {
    const section = dialog.closest<HTMLElement>("[data-section]");
    if (section && getComputedStyle(section).display === "none") dialog.close();
  });
}
