import { readFileSync } from "node:fs";
import { parse, type AtRule, type Declaration, type Node } from "postcss";
import { expect, it } from "vitest";

/* One accent, three meanings (owner, `2026-11-07`, design review call 1).
 * On a healthy console amber said press, live, waiting, pinned, data, a
 * setting that is on and the quiz key, and so said nothing in particular. It
 * now marks the one primary action in a group, the join code and live; a count
 * that asks the host to act may wear it, and so does the wall's vote count (the
 * room watching the race). Data, settings, positions and other states wear the
 * reading ink. This lists every kit selector that may paint with amber, with
 * its reason, so a new one has to say which of those it is. Focus rings and
 * hover feedback are the platform's affordances, not a state, and are listed
 * as such. */
const kit = parse(readFileSync(new URL("../../design/kit.css", import.meta.url), "utf8"));

const allowed: Record<string, string> = {
  // The one primary action in a group.
  ".btn--primary": "primary",
  ".field__send": "primary (Ask)",
  // The join code.
  ".marquee__cell": "the join code",
  ".glance__code": "the join code in a collapsed room's header",
  ".projector__empty-cue": "the empty wall's pointer at the code",
  // Live.
  ".lamp--live": "the live lamp (its reduced-motion ring)",
  ".chip--live": "live, and a count that asks the host to act (\"1 waiting\", \"Waiting for you\")",
  ".onair": "live",
  ".panel__head--lit": "the live room's head",
  ".presenting-bar": "the wall is being presented, live",
  // A count that asks the host to act.
  ".table__stat--waiting": "waiting questions in a live or upcoming room",
  ".table__stat--waiting .table__stat-label": "the same count's label",
  ".meter--alert .meter__value": "a meter that asks for attention",
  // The participant's own press, and the wall's race (owner, `2026-11-07`).
  ".vote.is-on": "the voter's own cast vote",
  ".vote.is-on b": "the voter's own cast vote",
  ".projector__votes": "the wall keeps amber vote counts (owner, call 1)",
  // Input feedback, focus and hover: affordances, not states.
  ".mono-action--icon.is-done": "a copy confirmation, one short transition",
  ".screen :focus-visible": "the focus ring",
  ".btn:focus-visible": "the focus ring",
  ".check input:focus-visible + .check__box": "the focus ring",
  ".field__input:focus": "the text field's focus edge",
  ".cl-tagInputContainer.field__input.field__input--addresses:focus-within": "the invite field's focus ring",
  ".bar__home:hover": "hover",
  ".mono-action:hover": "hover",
  ".page__back:hover": "hover",
  ".field__picker:hover:not(:disabled)": "hover",
  // Links in reading pages and the offer's address.
  ".prose a": "a link in a reading page",
  ".room-brand__go": "the offer's address, doing a link's job",
  // The front door's lit half (design/README.md, "The front door borrows the instrument").
  ".card .icon": "the front door's claim cards",
  ".compare__col--after .compare__item .icon": "the front door's lit column",
  ".plan__item .icon": "a plan's list on the public pricing page",
  // Clerk's surfaces, through their appearance hooks.
  ".cl-tagPillContainer.field__address": "Clerk's invite pill",
  ".cl-navbarButton.clerk-accent.cl-active": "Clerk's own navigation",
  '.cl-tabButton.clerk-accent[aria-selected="true"]': "Clerk's own tabs",
  ".cl-profileSectionPrimaryButton.clerk-accent": "Clerk's section action",
  ".cl-profileSectionPrimaryButton.clerk-accent:hover": "Clerk's section action",
  ".cl-profileSectionPrimaryButton.clerk-accent:focus-visible": "Clerk's section action",
  // Clerk's own focus rings and links, repainted readable (`kit.css`, "Clerk's edges").
  '.cl-input.cl-input[data-variant="default"]:not([data-feedback="error"], [data-feedback="warning"], [data-feedback="success"]):is(:focus, [data-focus-within="true"])': "the focus ring",
  '.cl-button.cl-button.cl-button[data-variant="outline"]:not(:disabled):focus-visible': "the focus ring",
  ".cl-footerActionLink.cl-footerActionLink": "a link",
  ".cl-footerActionLink.cl-footerActionLink:is(:hover, :active, :focus-visible)": "a link",
  ".cl-formFieldCheckboxLabel.cl-formFieldCheckboxLabel a": "a link in the consent line",
  ".cl-formFieldCheckboxLabel.cl-formFieldCheckboxLabel a:is(:hover, :active, :focus-visible)": "a link in the consent line",
  '.cl-menuButton.cl-menuButton[data-color="primary"]': "Clerk's section action",
  '.cl-menuButton.cl-menuButton[data-color="primary"]:is(:hover, :active, :focus-visible)': "Clerk's section action",
  '.cl-button.cl-button.cl-button[data-variant="link"]': "a button Clerk draws as a link (Resend, edit address)",
  '.cl-button.cl-button.cl-button[data-variant="link"]:is(:hover, :active, :focus, :focus-visible)': "a button Clerk draws as a link",
  ".cl-backLink.cl-backLink": "a link",
  ".cl-backLink.cl-backLink:is(:hover, :active, :focus-visible)": "a link",
};

function inKeyframes(node: Node | undefined): boolean {
  for (let parent = node?.parent; parent; parent = parent.parent) {
    if (parent.type === "atrule" && /keyframes$/.test((parent as AtRule).name)) return true;
  }
  return false;
}

it("paints amber only on the primary, the code, live and the listed affordances", () => {
  const used = new Set<string>();
  kit.walkDecls((declaration: Declaration) => {
    if (!/var\(--(amber|state-live)/.test(declaration.value) || inKeyframes(declaration)) return;
    expect(declaration.parent?.type).toBe("rule");
    if (declaration.parent?.type !== "rule") return;
    for (const selector of declaration.parent.selectors) {
      expect(allowed[selector], `${selector} { ${declaration.toString()} } wears the accent; data, settings and positions take the reading ink`).toBeTruthy();
      used.add(selector);
    }
  });
  expect([...used].sort()).toEqual(Object.keys(allowed).sort());
});

it("draws data bars, ticks, ranks and the pinned row in the reading ink", () => {
  const declared = (selector: string) => {
    const found: Record<string, string> = {};
    kit.walkRules(rule => {
      if (rule.parent?.type !== "root" || !rule.selectors.includes(selector)) return;
      for (const node of rule.nodes) if (node.type === "decl") found[node.prop] = node.value;
    });
    return found;
  };
  expect(declared(".meter__fill").background).toBe("var(--data-ink)");
  expect(declared(".check input:checked + .check__box")).toMatchObject({ background: "var(--text)", color: "var(--panel)" });
  expect(declared(".qrow__rank").color).toBe("var(--mute)");
  expect(declared(".qrow--pinned").background).toContain("var(--pinned-wash)");
  expect(declared(".survey__mine").color).toBe("var(--text)");
  expect(declared(".choice--on")["border-color"]).toBe("var(--text)");
});
