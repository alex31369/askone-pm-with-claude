# design/ — "Signal desk"

The approved direction and the kit every AskOne screen is built from.

This README is AskOne's design system: the direction, the tokens, the primitives and the reason each rule exists here. Two lessons first:

- **When a change makes a sentence false, grep the product's public offer first** — `PlanSummary`, the landing, `/pricing`, the legal pages. Marketing strings carry no pins, so no gate goes red. (`2026-09-20`, K1 round 6: three surfaces were corrected and `PlanSummary` still pointed paying customers at a footer that held no logo.)
- **Measure the copy, not the container, against the neighbours in the same column.** A full-bleed card's box edges match its neighbours precisely because it is full-bleed; its first word sat at x=14 beside cards starting at 30. The repair is equality with the neighbour that is already right, pinned as that equality, never a literal. (`2026-09-21`, the acquisition slot, round 1.)

**The rule: compose, never invent.** If a screen needs something the kit does not
have, add a *modifier to an existing primitive* here and use it. A one-off style
in a screen is a bug — the second screen that needs it will not find it.

| File | Holds |
|---|---|
| `tokens.css` | every colour, type size, space step, radius and duration. The only place a raw value may appear |
| `kit.css` | the primitives, built from tokens only |
| `artboards/screens.js` | the two Phase 1 screens, composed from the kit with no styles of their own |
| `artboards/index.html` | both screens on one canvas, with their empty states — open this one |
| `artboards/host-rooms.html`, `artboards/room-phone.html` | each screen on its own, at full size |
| `artboards/artboard.css` | the chrome around the artboards. Not part of the product; nothing here ships |

Open `artboards/index.html` in a browser — no build, no server, no keys.

---

## The direction

A dark house and a lit stage. The host runs a live room from a dark hall against
a clock; the audience reads a phone held low. So the product is an **instrument**:
the join code is a marquee legible from the back row, every count is tabular and
in the same place every time, and a question's rank sits in its own gutter, where
it is a fact rather than an impression.

**One kit, two token sets, two visible choices: Light and Dark.** ThemeSwitch
uses the existing `TabsChoice` / `TabChoice` segments: a labelled Theme group
with two keyboard-reachable, 44px pressed buttons. The visible choices are lucide
Sun/Moon icons; accessible names and hover titles remain Light/Dark. The pressed
icon keeps the segment's distinct fill and foreground. The pressed choice tracks
the palette currently shown. With no preference cookie, CSS follows
`prefers-color-scheme` and the control follows live device changes too. There
is no System control. Choosing the device's current palette removes the cookie
and resumes following it; choosing the other sets `askone-theme=light|dark`
for up to one year. Later device changes preserve an explicit preference,
including when they happen to match it. Absent or invalid cookies mean follow
the device.

The cookie is read on the server. ThemeSwitch lives in the member Bar and
audience RoomHead, updates the cookie and attribute together, then refreshes
the server render so viewport metadata follows too. No inline theme script or
localStorage. Every surface still paints its own background. The theme cookie holds a
presentation preference and no identifier.

The projector re-scopes the dark palette with `data-theme="dark"` and paints its
own foreground too. QR paper and ink are identical in both sets: a camera must
always see dark modules on light paper. Shared type and geometry inherit into
the projector so the loaded `next/font` aliases are preserved.

**The signature is the marquee.** Six lit cells carrying the join code: the one
thing a room full of people must read off a screen and type correctly the first
time. It is the only element allowed to glow. Where no room is open, the same
cells sit unlit — the empty state is the shape of the full one.

**Spend the boldness there and nowhere else.** Everything around the marquee is
quiet: flat panels, hairlines, no shadows except the phone's own frame. The live
lamp is the only ambient animation; brief, input-triggered confirmations may
move once and settle.

---

## Tokens (`tokens.css`)

### Colour

| Token | Dark | Light | Means |
|---|---|---|---|
| `--house` | `#121016` | `#F6F3F9` | the page |
| `--panel` | `#1A1722` | `#FFFFFF` | content surface |
| `--panel-2` | `#221E2C` | `#EFEAF4` | nested surface |
| `--raise` | `#2B2537` | `#E4DEEC` | inert fill/track |
| `--text` | `#F1EEF6` | `#1C1626` | questions, names, numbers |
| `--mute` | `#948EA6` | `#655D74` | readable supporting text: placeholders, ranks, empty values, the wall's address and names |
| `--faint` | `#635D74` | `#8A8399` | disabled controls and decorative glyphs only — never text a person reads (2.81:1 on the dark panel, 3.63:1 on the light) |
| `--line` / `--line-strong` | light 10% / 40% | dark 10% / 50% | structure / interactive edges; rendered controls clear 3:1 |
| `--hover` | text at 11% | text at 6% | the hover fill of ghost, quiet, menu and boxed `.mono-action` controls; a tint, so it reads on any surface |
| `--amber` | `#FFB338` | `#FFB338` | primary fill and live lamp |
| `--amber-ink` | `#1A1200` | `#1A1200` | text on amber fill |
| `--amber-text` | `#FFB338` | `#8A5A00` | readable accent links, chips, marquee |
| `--mint` | `#63D9A8` | `#237452` | answered text |
| `--mint-ring` | dark mint at 35% | light mint at 35% | answered chip ring |
| `--amber-ring` / `--amber-pulse` | amber at 40% / 55% | identical | live chip ring / pulse start |
| `--amber-panel-wash` / `--amber-marquee-wash` | `oklch()` on amber's 74.4° hue, at their surface's lightness | the same, light | lit panel head (on `--panel`) / marquee cell (on `--house`). Mixed in OKLCH, each for its one surface: translucent amber composited onto the plum ground landed at 1° and 39°, a warm grey (`2026-11-07`; `tests/unit/theme-washes.test.ts` holds each within 8°) |
| `--data-ink` | `--text` at 55% | `--text` at 55% | survey and meter bars: data is not the accent (call 1, `2026-11-07`); ≥3:1 on `--raise` |
| `--pinned-wash` | `--text` at 5% | `--text` at 4% | the pinned question's row: a position, not an action |
| `--elevation-0` … `-3` | `--house` / `--panel` / `--panel-2` / `--raise` | the same | the elevation scale: a surface is raised by stepping its ground, never by a shadow |
| `--rose` | `#FF7A7A` | `#B12F46` | errors/destructive text |
| `--rose-hover` | rose at 12% | rose at 8% | the hover fill of a `--danger` button: rose's own tint, as `--hover` is text's |
| `--qr-paper` / `--qr-ink` | `#F1EEF6` / `#121016` | identical | camera contrast |

Use the semantic state aliases for lamps and status roles. `--state-live` is
still the amber fill; small accent text uses `--amber-text`.

**Amber marks three things: the one primary action in a group, the join code
and live** (owner, `2026-11-07`, design review call 1; it replaces "amber means
live, primary and your turn"). On a healthy console amber had come to say
press, live, waiting, pinned, data, a setting that is on and the quiz key, and
so said nothing in particular. A count that asks the host to act may wear it
(**1 waiting**, *Waiting for you*), and the wall keeps its amber vote counts,
the room watching the race. Everything else that reports — survey and meter
bars (`--data-ink`), a ticked setting, a rank, the pinned row (`--pinned-wash`
and a neutral *Up next*), *Your choice*, the quiz key, a picked option — wears
the reading ink. Focus rings and hover feedback are the platform's affordances
and keep amber; a focus ring is the readable `--amber-text`, which holds 3:1
where `--amber` read 1.6:1 on the light page (`2026-11-22`, below).
`tests/unit/kit-accent.test.ts` lists every kit selector that
may paint with amber and says which of those it is. Mint remains
reserved for answered work. Both explicit Light and System-light declare the
same palette; tests fail if those copies drift. `--line-strong` is composited
over house, panel and nested panel before checking the 3:1 control-boundary
floor; `--line` stays at 10% because it draws structure, not controls.

### Type

Two faces: a warm display voice and a clear reading face. H1 replaces the three
Plex cuts throughout the product; the Phase 1 artboards remain historical.

| Role | Face | Carries |
|---|---|---|
| `--font-display` | Bricolage Grotesque 600/700 | page and panel titles, empty-state titles, survey questions, projector headlines, join codes |
| `--font-body` | Figtree 400/500/600 | body, labels, captions, footnotes, meta, controls and columns of numbers; a meter's lone numeral takes the display face at 600 |

Scale: `--fs-display-l 34` · `-m 30` · `-s 19` · `-xs 17` · `--fs-body 14.5` ·
`--fs-body-s 13` · `--fs-caption 13` · `--fs-label 12.5` · numerals
`--fs-numeral-l 30` (marquee) · `-m 26` (meter, display face) · `-s 14` (vote).

Weights: `--fw-regular 400` · `--fw-medium 500` · `--fw-semibold 600` ·
`--fw-bold 700`. The wall's own steps: `--fs-wall-label 19` (the side
column's captions and the votes column head) and `--fs-wall-address 26` (the
room address, which steps down only to fit its column on one line).

Every column of digits gets `font-variant-numeric: tabular-nums`. Labels and
pill-shaped chips use the reading face, sentence case, weight 500, zero tracking
and muted ink. Live uses weight 600. Codes retain `--ls-code` (.08em).
There is no mono face, including for URLs. The historical `MonoAction` component
name remains an API name; its rendered voice is Figtree sentence case.
The projector footer alone retains uppercase label phrases for the wall;
its URL explicitly opts out, preserving the case-sensitive address.

### Space, shape, motion

Space `--s-1 4` → `--s-10 56`. Radius `--r-1 3` · `--r-2 6`
(controls) · `--r-3 10` (panels) · `--r-pill`. `--tap 44px` is the floor for
anything a thumb hits in a dark room, and the height of every control;
`--h-bar 52px` is the member screen's bar. `--dur .16s` and `--ease` are the
transition tokens; `--dur-lamp` (2s) is the live lamp's cycle, the only looping
animation. Layers: `--z-base 0` and `--z-float 20`, for a control that floats
over the page (the presenter's bar, *N new questions*); dialogs and popovers
live in the browser's top layer and need none. Icons: `--icon-s 12` ·
`--icon-m 16` · `--icon-l 26`, every glyph drawn at `--icon-stroke` (1.75), set
once on `.icon`. Elevation is the ground's steps (`--elevation-0` … `-3`, per
palette). `tests/unit/kit-floor.test.ts` asserts every floor token exists and
that `kit.css` takes weight, layer and duration only from them (`2026-11-07`;
the design method's floor, which the review of `2026-11-06` found short).

---

## Primitives (`kit.css`)

Naming is `.block`, `.block__part`, `.block--variant`, `.is-state`. In the app,
each block becomes a component of the same name.

| Primitive | Parts | Variants / states |
|---|---|---|
| `.screen` | `__content` | the root of any screen: paints the ground, sets the focus ring and inherited text wrapping; participant content uses a reading measure |
| `.icon` | — | size via `--icon` (default 16px); shared inline alignment at every size |
| `.stack` `.cluster` `.push` | — | the only layout helpers; gap via `--gap` |
| `.label` | — | `--bright` |
| `.lamp` | — | `--live` (pulses), `--good`, default off |
| `.bar` | `__mark` `__home` `__meta` `__tag` `__avatar` | `__home` links to `/rooms`, beside the unchanged lamp |
| `.btn` | — | `--primary` `--ghost` `--quiet` `--danger` `--sm` `--tap` |
| `.mono-action` | `--icon` (44px square, icon only) `--btn` (labelled) `--danger` (destructive, on hover) | — | a reading-face text control; the class name is historical |
| `.panel` | `__head` `__title` `__count` `__subtitle` `__note` `__split` `__rule` `__pane` `__summary` `__vendor` | `--flat`, `--disclosure` for native settings, `__head--lit`, `__pane--divided`, `__split--balanced`, `__split--live` for join details and meters; optional accessible title. `__vendor` reserves a tap-height row for a vendor's own control — Google's Sign in with Google button on the Meet panel — and styles nothing inside it |
| `.marquee` | `__cells` `__cell` `__foot` | `--unlit`, `--big` (on a wall rather than a desk) |
| `.meter` / `.meters` | `__value` `__track` `__fill` | `--alert`; columns via `--meter-cols`; `.meters--quiet` for secondary counts |
| `.table` (§ 8) | `__head` `__row` `__link` `__actions` `__name` `__code` `__stat` `__stat-label` `__num` `__meta` `__chev` | columns via `--cols`; `--rooms` keeps stats on phones; `__row--actions` has sibling link and action regions |
| `.qrow` | `__rank` `__text` `__meta` `__by` `__actions` | `--pinned` `--answered` `--pending` |
| `.more` (§ 9b) | — | a 44px native popover trigger, under the vote and level with the last line of `.qrow__actions` (`QRow`'s `menu` slot) |
| `.overlay` (§ 9b) | `__head` `__title` `__close` | `--popover` is an anchored native `popover=auto`; `--dialog` is a native modal opened with `showModal()`. Both live in the top layer and cannot grow or be clipped by a row. Every dialog's head holds its title and an icon-only close |
| `.vote` | — | `.is-on`, `:disabled` (closed room / an optimistic question still saving); `--count` — the same column on a member's screen as plain tabular text, a `<span>`, never a button (call 4) |
| `.mono-action` | `--icon` (44px square, icon only) `--btn` (labelled) `--danger` (destructive, on hover) | — | `--icon`, `.is-done` for compact actions such as copy confirmation |
| `.chip` | — | `--live` `--answered` |
| `.onair` | — | the inline "on air" marker in a panel head |
| `.tabs` / `.tab` | — | `aria-selected="true"` is the client-tab state; `--segmented` uses navigation links with `aria-current="page"` or local-choice buttons with `aria-pressed` |
| `.roomviews` | — | public feed-gutter wrapper for segmented question navigation |
| `.choices` / `.choice` | `__pick` `__mark` `__body` `__title` `__badge` `__hint` `__more` `__more-head` `__more-body` | `--on` — the picked row. A vertical, explained choice: `aria-pressed` buttons in a `role="group"`, the same keyboard contract as `.tabs--segmented`, with the hint announced through `aria-describedby` rather than folded into each button's name |
| `.roomhead` / `.strip` | `__name` / `__stat` | the phone's status strip |
| `.field` | `__row` `__input` `__send` `__meta` `__you` `__error` `__group` `__count` | `--inline` — a form within a page; `--stacked` — labelled fields followed by actions; `__group--action` puts a trailing icon alongside its input; `__count--full` at the character limit |
| `.check` (§ 14b) | `__box` `__label` | one setting, stated as a sentence, under the field it qualifies |
| `.survey` (§ 14c) | `__body` `__head` `__question` `__options` `__option` `__choice` `__label` `__mine` `__count` `__bar` `__foot` `__summary` `__fold` `__line` `__line-meta` `__scale` `__step` `__step-share` `__step-track` `__step-fill` `__step-score` `__scale-ends` | a `.panel` for one survey; `--large` for the projector, `--folded` for a closed or draft survey on the console (a native `<details>` whose one line is the kind, the question and N answered; a draft the host just created or finished editing renders open, because Launch is its next step), `.check--radio` for single choice, existing meter tracks/fills for revealed results, and `__scale` for a rating's distribution in one row |
| `.console` | `__sections` | the member console's sections; at the phone layout `__sections` (a `.tabs--segmented` *Console section* group) shows one `[data-section]` at a time, the Questions segment carries the waiting count as a live `.chip` (named "Questions, N waiting"), and a switch closes any dialog in a section it hides; wider, `.console` adds no box |
| `.empty` | `__title` `__body` `__fine` `__ghost` | `--center`, `--middle`, `__title--sm`, `__body--sm` |
| `.page` | `__back` `__head` `__title` `__foot` | the member screen's content column; `PageBack` is a 44px navigation link above the title, outside the action row |
| `.inline-edit` | `__row` `__text` `__empty` `__form` | a pencil replaces a value with its field, Save and Cancel; room name and description share this state and layout |
| `.feed` / `.feed-end` | — | the scroll region between a fixed head and a fixed field / the host's populated final-page line |
| `.qr` | `__code` `__actions` `__url` | `--lg` — the join link for a camera |
| `.projector` | `__main` `__title` `__list` `__colhead` `__q` `__rank` `__text` `__by` `__votes` `__votes-label` `__side` `__foot` `__url` | the room from the back of the hall |
| `.lander` (§ 21) | `__nav` `__mark` `__link` `__hero` `__title` `__lede` `__cta` `__fine` `__section` `__head` `__sub` | the signed-out front door |
| `.site-bar` (§ 21) | — | the landing's nav (`SiteNav`) over a reading page — docs, privacy, terms, support — on the landing's column (`PublicLayout`) |
| `.cards` / `.card` | `__title` `__body` | a row of equal claims; columns via `--cards` |
| `.compare` (§ 22) | `__col` `__head` `__list` `__item` | the before and the after, side by side; `--after` is the lit column |
| `.prose` (§ 23) | `__meta` `__box` | the legal pages, `/support` and the `/docs` guides: a measure and a paragraph rhythm. `h3` steps below `h2` in the display face; `code` and `pre` use the reading face (no mono), a code block on `__box`'s surface with `pre-wrap`; a `table` (the REST reference) takes `pre`'s size with a hairline between rows |
| `.foot` (§ 24) | `__inner` `__links` `__fine` | supplied by Screen on every screen except the projector; all links open in a separate tab |
| `.glance` (§ 24b) | `__code` | a collapsed room's numbers, in its own header |
| `.plans` / `.plan` (§ 25) | `__name` `__price` `__list` `__item` `__foot` | a tier: what it costs, what it lifts, one way in. `--lit` marks the recommended one |
| `.copy-link` (§ 26) | — | a link to copy where nothing can open it: the address (`.address` text, or a read-only field for a one-time link) and the icon `CopyLink` beside it; `CopyAddress` is the one component |
| `.address` (§ 26) | — | an address shown as text: one unbroken token (with its label, for the meeting footers' Privacy and Terms) |
| *narrow* (§ 18) | — | phone rules at 720px for member screens **and the front door**; ordinary panel splits stack at 960px and meters reduce columns at 1400px. The compact live split stays beside the code through tablet widths, halves meters through 900px and stacks at 720px |

### Rules that came with the primitives

- **Every surface that renders text a person typed must wrap it completely,
  including a word with no spaces.** `.screen` supplies inherited
  `overflow-wrap: anywhere` to current and future primitives: questions,
  room names and descriptions, display names, survey questions and choices,
  and their console, audience and projector versions. Grid/flex text tracks
  must be shrinkable; no ellipsis, line clamp or hidden tail stands in for
  the text. Native single-line editors scroll as the caret moves; they do
  not display submitted content. The only kit `nowrap` exceptions are fixed
  action labels (`.btn`, `.mono-action--btn`), generated statistics
  (`.glance`, `.field__count`, `.survey__count`) and accessibility-only labels
  (`.visually-hidden`). None
  carries person-authored text. Word-cloud labels are the separate exception:
  their words wrap only at spaces, with a text-width budget and container-relative
  font cap preserving whole tokens. Long tokens get a full grid row before
  shrinking; nothing is clipped. `tests/unit/kit-text.test.ts` parses every
  kit declaration, requires the unconditional root rule and refuses weaker
  wrapping, truncation or unnamed exceptions anywhere, including media
  queries. Browser geometry also checks the complete wrapped line rects of
  a 300-character question, because a clipped tail can leave document width
  unchanged. Added `2026-09-17`, design pass stage A.
- **Content has a measure; the instrument still fills the window.** Member
  `.page` columns cap at `--measure-console` (1200px including padding) and
  center beneath the full-bleed Bar. Participant `Screen` content shares
  `--measure-participant` (72ch including gutters): the head, survey, feed
  and Ask field stay together at the body reading measure. The projector
  keeps its wall-sized layout; its purpose is reading from a distance.
  Width, centering and the full Bar are asserted from one layout at 3840px.
- **One invite field has one edge.** Clerk's `tagInputContainer` owns the
  `field__input--addresses` class through `clerkAppearance`. Actual kit CSS
  gives it the border and focus-within ring, including in portalled Clerk
  dialogs. A nested appearance object flattened in the loaded renderer;
  object-shape unit assertions never proved those selectors reached the DOM.
  Keep the tall shape: Clerk accepts several addresses via comma, space,
  Enter or a separated paste. The empty editor's minimum height derives from
  the 80px field minimum minus its padding/border; a native input does not
  stretch into an indefinite flex height. With addresses present, pills
  wrap at their natural height and the editor retains its 44px minimum.
  The editor is always transparent and borderless. Focus retains the strong
  border and adds an `--amber-text` ring, readable in both palettes. Real
  browser assertions measure empty idle/focused and populated states; no
  invitation is sent.
- **An icon belongs in its text run.** The shared `.icon` is inline-block
  with a small negative vertical alignment, so 10px chips, 11px hints and
  13px footnotes inherit the same rule. Flex/grid parents still align icon
  items through their normal layout.
- **Button variants say how much an action matters, and Cancel takes its row's weight.**
  `--primary` is the one action a group exists for; there is at most one per
  group. `--ghost` is a secondary action that does something (*Save and mark
  answered*, *Choose logo*, and every other text button). `--quiet` is held to
  an allow-list: an icon-only button with an `aria-label`, or a toggle in a
  panel's own head. Billing details Edit qualified until `2026-11-17`, when the
  section moved it to the end of its content; it is ghost there. Text navigation is a link in the
  primary or secondary variant, never quiet (the `ui-design` skill, v1.6.0,
  `2026-11-07`: eleven text buttons had been quiet, six of them navigation, such
  as *Next questions*, *Open as a participant* and *Sign in*; all are ghost now,
  and `tests/unit/kit-quiet.test.ts` scans every use). **The public bar is the
  exception: its ways on are `.lander__link` text links** (`LanderLink`: body
  ink, no box, a 44px target, underlined on hover), and its one boxed control
  is the primary, *Start free* or *Your rooms* (owner, `2026-11-08`: "Pricing
  and Sign in at the top of the landing page should be links"; as ghost buttons
  they put two boxes beside the primary and were 35px tall at 390).
  `tests/unit/site-nav.test.ts` pins it.
  **Cancel is always `--ghost`** (owner, `2026-10-06`, "of course secondary"),
  whatever else is in the row: the room description, the survey editor, the
  new-room form, the close-room and moderation confirmations, the Meet and
  Zoom panels, the comment editor and the API-token revoke dialog. It replaces
  the `2026-09-25` rule that kept Cancel quiet beside a lone primary and ghost
  only beside another boxed button; that rule was itself the finding that a
  quiet Cancel reads as loose text next to boxed buttons, and a lone primary is
  a boxed button too. A trailing action (*Remove comment*) is pushed to the
  row's end.
- **Three button tiers, styled the same everywhere** (`2026-10-06`). `--primary`
  (amber fill, hover brightens), `--ghost` (hairline, hover fills `--hover`) and
  `--quiet` (text only, hover fills `--hover` too, so every enabled button
  answers the pointer). None of the rules is scoped to `.screen`: the API-token and
  logo pages render inside Clerk's organization modal, outside `.screen`, where a
  scoped primary had no fill, no colour and no hover. **A button never changes
  variant because it is disabled** — `Create token`, `Upload logo` and `Launch`
  used to swap primary for ghost while unavailable, so the unavailable control
  looked more like a button than the available one; each keeps its variant and
  the disabled rule makes it inert. Variants that change with *context* (the
  projector action being primary only while a room is open) are unaffected.
- **`--danger` is ghost's destructive twin, not a fourth weight** (`2026-10-06`,
  owner: *"make Close room clear, maybe red"*). Rose text and a rose hairline at
  rest, so the control is findable before a pointer reaches it; hover fills
  `--rose-hover`; disabled is ghost's disabled rule itself (one selector list),
  with `.btn:disabled`'s `--faint` label. It sits where a ghost would, so a
  group's one primary stays amber, and Cancel stays ghost beside it. Use it for
  an action that ends something people are using and that the person must be
  able to find on returning to a screen: **Close room** in the Zoom and Meet
  host panel, where it was a quiet button at the foot of the keep panel and
  nearly invisible, and that confirmation's **Close room**, beside a ghost
  **Keep it open** holding the initial focus; and the member console's **Close
  room** and its confirmation's **Close room** beside a ghost **Cancel**, which
  until then were a ghost trigger and an amber **Close** (a destructive
  confirm is never the amber primary). Both stand apart from the actions that
  run the room behind the kit's `--line` hairline: in the panel the row is its
  own divided pane (`.panel__pane--divided`), in the console's action row a
  vertical rule (`.room-actions__close`) — owner: *"add separator before Close
  room"*. Destructive actions reached through `…` keep `.mono-action--danger`
  (rose on hover only), because there the distance is the safeguard — except
  **Close room**, which is `.btn--danger` in the dashboard's menu too
  (`2026-11-07`: one action, red on the console and grey in the menu), and every
  confirmation those menus open, whose destructive action is `.btn--danger`
  beside a ghost Cancel, as the console's own are. `tests/unit/button-tiers.test.ts` pins it
  against ghost and measures both palettes; the button/link invariant in
  `tests/e2e/theme.spec.ts` includes it.
- **Inside a meeting, a link is an address to copy** (`2026-10-06`, owner: *"We
  can't click this link in Zoom"*). Zoom's app webview opens nothing, so the
  meeting panel and its toolbars hand out no anchor that leads off the panel:
  the join link, the projector (outside a working meeting SDK), the admin link
  and the keep link are `CopyAddress` — the address and the console's icon
  `CopyLink`, named for the link ("Copy join link"), selecting the address with
  a Ctrl+C hint where the frame refuses the clipboard. Short addresses are
  `.address` text; one-time links sit whole in a read-only field. Privacy and
  Terms in those footers are `.address` text too (`MeetingLegal`), never links;
  the consent sentences on the start screens keep their links. The console,
  which runs in a browser, keeps its clickable join link beside the same copy
  control.
- **Google's Sign in with Google button is Google's, not a fourth tier**
  (2026-10-06). The Meet panel's signed-out state renders it with Google
  Identity Services' `renderButton` into `PanelVendor` (`.panel__vendor`),
  because Google's Marketplace review requires the official button beside
  One Tap and rejected our amber "Sign in with Google to start". The kit
  styles nothing inside it; it follows the shown palette as far as Google
  allows — `filled_black` on Dark, `outline` on Light — at `size: large`,
  `text: signin_with`, `shape: rectangular`, as wide as its column (200–400px,
  Google's limits). It is the panel's one call to action, so the screen carries
  no amber primary beside it; the picker below keeps its own `Open room`.
- **Disabled buttons must look unavailable before a person tries them.** Answer
  without a choice and Launch beside another live survey had no disabled
  appearance. The existing `.btn` uses muted text, a panel-colored primary with a `--line` ring and a
  quieter ghost border; each variant excludes disabled buttons from hover.
  Enabled button appearances stay unchanged. Added `2026-09-16`, `011` stage 5a.
- **Projector survey results need the wall's type scale.** The 19px options and
  17px counts were dwarfed by the projector's 36px Q&A. `.survey--large` keeps
  its question at 34px and raises options, counts and the summary to the
  existing 30px token for back-of-room reading. At the existing 720px breakpoint,
  a host checking the projector on a phone gets 19px options beside 19px Q&A
  and a 30px survey question matching the room title. Counts and summary step
  down to 17px so they do not outweigh the bars beside the smaller labels;
  the wall retains 30px. Both result numbers stay visible on the projector.
  The owner's F1 measurement found that retaining 30px on a 390px preview made
  the count column wider than its bar and the summary three lines tall.
  The stage-5a narrow rule is therefore restored (`2026-09-17`). Both 390px and
  1920px captures need visual inspection.
- **Structure encodes something true.** The rank numeral in `.qrow__rank` is the
  question's position and moves when the room votes. An answered question gives
  up its number and takes a mint check — it is out of the running. A waiting
  question has no position yet: its gutter holds a lucide `hourglass` beside its
  Waiting chip, on the phone and the console alike — never `··` or `—`, which
  read as a glitch (`2026-11-07`). Never number a list that is not ranked.
- **A choice whose options need explaining is a list, not a segment.**
  `.tabs--segmented` is right when the option names are the whole story — Light
  / Dark, Moderate / Audience view. Moderation is not: "None", "Manual" and "AI"
  are three words that tell a host nothing about what will happen to their
  audience's questions, and the host chooses before the room has an audience,
  so there is nothing to watch at the moment of choosing. It *is* changeable
  later under `room:manage` — but that is a confirmed, consequential action
  (switching to None publishes the whole waiting queue), not a toggle anyone
  tries out mid-session. Either way the words have to carry the decision.
  So `.choices` gives each option a name, a sentence,
  and — where there is more to say — a native `<details>` the thumb can open.
  The sentence sits *inside* the button, so tapping it picks the option, and is
  announced as the button's description rather than part of its name: a name a
  paragraph long is what a screen-reader user hears on every pass through the
  group. The picked row is named by a `--text` edge, a step of the ground
  (`--panel-2`) and a filled mark, never by amber (`2026-11-07`, call 1) — this
  states the current state, while the Confirm
  button beneath it is the action. `<details>` rather than a tooltip because the
  owner asked for it to work on a phone, and a tooltip is a hover affordance
  with no touch equivalent. Added `2026-09-21`, K3; needs a 390px geometry check
  because the mark must not shrink before the sentence beside it wraps.
- **Question view switches navigate.** `.tabs--segmented` extends the existing
  tabs with sentence-case, 44px navigation links. The container clips selected
  fills to its rounded border; view links preserve scroll while remaining
  deep-linkable. The member Questions panel places Moderate / Audience view /
  Answered in its heading beside the waiting/moderation chip. The public phone
  places Live / Answered above Top / Recent; the first pair uses links with
  `aria-current`, while the sort pair retains client tab roles. `.roomviews`
  aligns the public segment with the feed gutter without adding another panel.
  The participant link sits under the join URL with Copy and QR. The projector
  has no view control because nobody operates a wall. Organization management
  lives behind Clerk's switcher; no second Settings gear is rendered. Added `2026-09-16`, `011`
  stage 5a and J3; the console and public segmented controls and Surveys panel
  require 390px geometry checks.
- **One level down has one exit above the title.** Room consoles and the
  moderator invitation page use `PageBack` (All rooms); the action row holds
  actions for the current screen. The Bar mark also links home, with the kit's
  accent hover and focus treatment. Neither navigation link is a button.
- **Room details open where they are read.** `InlineEdit` generalizes the
  description's pencil/Save/Cancel pattern for the open and closed room name.
  It resets drafts on opening, retains refused drafts and restores pencil focus
  after Save/Cancel. PreparedRoomEditor keeps name and Starts in one form,
  because saving those details is one intent. Both writes remain `room:manage`.
- **Room settings are a deliberate second task.** A native, initially collapsed
  Room settings disclosure at the end of the console holds name, moderation and
  description. Upcoming rooms keep name and Starts in the same form. The
  moderator sees the moderation state without management controls. The live
  panel holds only the join details and current meters. Added `2026-09-18`, H1.
- **An empty queue is a statement, never a skeleton.** Empty question lists use
  text alone; `.ghostq` is retired. A populated final page says that every
  question is shown. The all-empty dashboard keeps its unlit marquee, the
  product's real signature. Updated `2026-09-18`, H1.
- **State is form as well as text.** A pending question is a chip *and* a changed
  gutter; live is a lamp *and* a word. Colour is never the only carrier.
- **One accent, three meanings, one ambient animation.** Amber is the one
  primary in a group, the join code and live (above); if a new element needs
  attention, it competes with the marquee — check that it should, and add it to
  `tests/unit/kit-accent.test.ts` with its reason. Input feedback may use the
  same amber for one short transition; mint remains reserved for answered work.
- **A refusal is part of the field that caused it.** `.field__error` is one of
  the places `--rose` appears (the others are destructive controls, listed
  below): the room is full, the question is too long, the room has closed. It replaces the field's left meta line rather than adding a bar of
  its own, so nothing moves. Added `2026-08-27`, building `004`.
- **The list is the resting screen; creation comes when asked for.** One amber
  New room button opens the form in a dialog and focuses its name (owner,
  `2026-11-07`: it used to open in place above the list). A created room closes
  the dialog, and Cancel, Escape or the head's close restore trigger focus;
  while a create is in flight only its outcome closes it. Closing keeps its draft and request identity;
  an uncertain retry must still identify the same creation. The two submissions
  are Open now / Save as upcoming. Supplying Starts makes saving the first
  action and Enter's default; either action remains available without Starts.
  When the plan refuses the default and the other action works, the available
  one leads — first, primary, Enter's target — and the refused one follows
  Cancel as a disabled ghost with its reason beside it (`aria-describedby`),
  never in the meta row under Cancel; the form must never show no primary
  (`2026-11-07`, design review). All controls retain 44px targets. Updated
  `2026-09-18`, H1.
- **Starts explains its effect beside its affordance.** Both creation and the
  prepared-room editor use the same native datetime input with a lucide Calendar
  control inside the field. The icon button requests the native picker;
  missing or refused `showPicker` falls back to focus. Input clicks retain the
  native segment editing and mobile picker behavior. The visible label names
  the input, including its optional status. The creation hint explains that entering Starts makes Save as upcoming
  the default; the prepared editor explains that the time is information and the
  host still opens the room manually. Hints are associated with their inputs.
  Everywhere a start time is shown it reads **Starts** Nov 7, 23:25 — never
  "Opens", because the room opens only when the host chooses Open now; the
  rooms list's Starts column shows the bare time under its header
  (`2026-11-07`). Added `2026-09-17`, F1; shipped `2026-09-18` as `011-f1-2026-09-18`.
- **Sign-in centres its form above the shared footer.** `.empty--middle`
  centres on both axes. Clerk's own components sit inside it and wear the
  tokens through `appearance` (`src/lib/clerk-appearance.ts`). Added
  `2026-08-27`, building `004`.
- **The QR is dark-on-light, always.** An inverted code is legal and some
  scanners still refuse it, so `.qr__code` paints pinned `--qr-paper` under `--qr-ink`
  modules in both themes; surrounding colors cannot invert a code. Prepared
  and open consoles show it on request; closed consoles keep a readable Q&A
  link without a QR. The projector shows it while the room is prepared or open;
  a closed wall has none (call 2, below). Added `2026-08-27`, building
  `005`; console lifecycle corrected `2026-09-17`, design stage B.
- **The projector is the surface nobody touches.** No controls, no hover, no
  focus ring to earn: `.projector` is read from ten metres away, so the rank
  keeps its gutter and the count keeps its column and a question that overtakes
  another visibly moves. Added `2026-08-27`, building `005`.
- **The wall's side column is typed for the wall, not the desk** (`2026-11-07`).
  Its captions ("Join code", "Active (5m)", "Questions") take `--fs-wall-label`
  and its address `--fs-wall-address` in `--mute`, one unbroken token that steps
  down only to fit its column (`ProjectorUrl` hands CSS its length): the address
  is the way in for everyone who cannot scan, and it was 13px in `--faint` beside
  36px questions. The asker's name is `--mute` too. The list carries one column
  head, **Votes**, over the counts, which keep their amber (owner, `2026-11-07`).
- **A closed wall says so first** (owner, `2026-11-07`, design review call 2).
  Under the room's name, in the main column at display size: **This Q&A has
  ended**, and a line under it — *The questions stay readable at the address
  under the code.* where questions are on the wall, *The queue is empty.* where
  none are (the feed is filtered, so the wall cannot say none were asked). The
  marquee is `--ended`: unlit cells whose characters stay `--mute`, readable,
  because the address under it ends in them; there is no QR, because a closed
  room admits nobody; the address stays in the side column. The vote counts
  lose their amber: there is no race left to watch. It used to look exactly
  like an open wall, with *This room is closed* at 13px in the side column.
- **Where you are is drawn in neutral ink** (`2026-11-07`). A selected `.tab`
  (Top / Recent) is `--text` with a `--text` underline, like the selected
  segment's neutral fill 80px above it; the accent is for what can be pressed.
- **A room's name is its row's link, and looks it** (`2026-11-07`): underlined in
  `--line-strong` at rest, full ink under the pointer. Before, a rooms-list row's
  only visible control was its `…`.
- **On a member's screen the vote column is a count, not a control** (owner,
  `2026-11-07`, design review call 4). Nobody votes there, so `VoteCount`
  renders the arrow and the number as text (`.vote--count`: no edge, no hover),
  where a disabled box used to look pressable and announce itself as a button.
  **Approve is the waiting row's one small primary** (`.btn--primary
  .btn--sm`), on the console and in the meeting host panel: it is what the row
  exists for, and Reject stays the plain secondary beside it. Only while the
  room takes questions: on a closed room the room's own action (Reopen, Start
  a new Q&A) is the one primary, and Approve stays plain — whether a closed
  console should offer it at all is the owner's open question.
- **A counter at its limit changes ink** (`2026-11-07`): `.field__count--full`
  is `--text`, so `300/300` is not the grey of `0/300`. Not rose, which is for a
  refusal: at the limit nothing was refused, the field simply takes no more.
- **An `--icon` control holds an icon and nothing else.** It is a fixed 44px
  square; a visible label does not fit and will print across whatever is beside
  it. `--btn` is the labelled one — it sizes to its word and keeps the height.
  The moderator's Approve, Reject and Ban shipped with the wrong one and read
  "APPROVREJECT BAN" on a real screen, while every DOM assertion passed. A
  label overflowing its control is geometry, and is tested as geometry now.
  Added `2026-09-04`.
- **`--rose` has two more homes, both destructive controls.** On hover,
  `.mono-action--danger`: a ban reaches every room a workspace owns and takes
  the person's questions with it; sitting in the same grey as Reject, one slip
  away, it did not look like what it is. Since `010` it does not sit on the row
  at all: it lives inside the `…` disclosure (`§ 9b`), and the `…` sits under
  the vote — the far corner of the row from Approve — so the pointer has to
  travel and then answer. Ban and Delete behind `…` use the same class. At
  rest, `.btn--danger` (`2026-10-06`, above): Close room and its confirmation
  in the meeting host panel, in the member console and, since `2026-11-07`, in
  the dashboard's menu, where a host must find the control without hunting for
  it; and the destructive action of every confirmation `…` opens. In the kit `--rose` appears in these
  three places — `.field__error`, `.mono-action--danger`, `.btn--danger` — and
  no others (outside it, only as Clerk's `colorDanger`); a new destructive
  control joins one of the two classes rather than painting rose itself.
  Added `2026-09-04`, revised `2026-09-16` and `2026-10-06`.
- **Every room has a working console and a compact dashboard row.** Live,
  Upcoming and Past use the same Table rows. Navigation carries name, code,
  then named question/waiting/participant/time columns for Live and Past, and
  Starts and Moderation for Upcoming — a header names what its cells hold, and
  an Upcoming cell holds a policy, not a count (round 24); the sibling action
  region carries `More`. Only nonzero waiting counts use amber within a row, and
  only in a live or upcoming room: a past room's waiting questions are history,
  so its count is plain (owner, `2026-11-07`, call 7). Live's
  lamp belongs to the section head; section counts are muted numerals. Mobile
  rows stack their named values instead of hiding the counts. The dashboard has
  no QR, marquee, meters or description, except its all-empty unlit marquee.
  The console owns those details. Row actions retain every room's projector
  and permission-gated lifecycle controls. Upcoming is the visible name for the
  unchanged `prepared` lifecycle. Updated `2026-09-18`, H1.
- **A narrow rule that is never measured is a rule that is never applied.**
  The front door's whole `max-width: 720px` block was inserted inside
  `@keyframes lamp-pulse` — legal CSS, silently ignored, and the landing page
  had never once collapsed on a phone. Nothing caught it because every
  assertion was about the DOM. Layout claims now get geometry assertions:
  same left edge, stacked order, no sideways overflow
  (`tests/e2e/landing.spec.ts`). Added `2026-09-04`.
- **A setting states a sentence, and keeps its native input.** `.check` styles a
  real `<input type="checkbox">` rather than dressing a `<div>` as one, so the
  label, the focus ring and the form value come for free — three things a
  hand-rolled control gets wrong one at a time. The box is 18px inside a 44px
  hit area, because a thumb in a dark hall does not aim. It is not a toggle: a
  toggle implies something happening now, and this decides how a room will
  behave once it exists. Added `2026-09-03`, building `007`.
- **A destructive decision keeps its confirmation.** Ban, prepared-room
  deletion and draft-survey deletion stay behind `…`; choosing one opens a
  modal before anything happens. Close room and moderation changes also ask
  in a modal. The frozen moderation snapshot and its server-side comparison
  stay unchanged. Revised `2026-09-17`, design stage E2.
- **One Overlay owns both presentations.** `More` uses the Popover API and
  `popoverTarget`; modal confirmations use `dialog.showModal()`. Escape,
  outside dismissal, initial focus, focus return, top-layer rendering and
  modal inertness belong to the browser. Overlay sets native `autofocus` on
  Cancel before opening (React's `autoFocus` prop does not emit the attribute).
  Its only synchronization effect configures and opens/closes a native dialog,
  and puts focus back inside an open one only when it was lost: the control
  that last held it left the dialog or was disabled under it (a write in
  flight), retried once the write settles (review rounds 2 and 5,
  `2026-11-07`/`08`). There is no key handler, document click listener or
  second overlay.
  Closing a popover before opening its confirmation lets the browser return
  to More first, so the dialog remembers a visible trigger. Async dialog
  triggers stay focusable with `aria-disabled`, avoiding disabled-target focus
  loss. Popovers contain ordinary buttons and links, with `aria-expanded` on
  More; no menu roles claim an arrow-key contract. CSS anchor positioning uses
  the native implicit anchor, flips near edges and caps width to the viewport.
  The popover owns one border; its items have none. The modal caps at 480px,
  the popover at 320px; both keep 16px viewport gutters and 44px targets.
  Revised `2026-09-17`, design stage E2.
- **Room actions have one vocabulary and one permission per entry.**
  `room-actions.ts` declares their labels, lucide glyphs, lifecycle states and
  exact server permission. `RoomActions` renders that list as the console's
  actions or the dashboard's popover. The open console leads with amber Open
  projector, groups downloads in one Export popover, and separates Close room
  at the right, behind a hairline, in the danger tier (`2026-10-06`). Upcoming
  Delete stays behind More. Dashboard Close room has a divider before it and is
  rose at rest (`.btn--danger`, `2026-11-07`), retaining its confirmation, whose
  Close room is `.btn--danger` beside a ghost Cancel. A moderator retains only Open projector
  from this list; their question, ban and survey controls keep their separate
  permissions. Projector is explicitly public and has no member permission.
  Tests compare both renditions, the real role/capability matrix, and each
  declared permission with the guard executed by its server endpoint.
  Added `2026-09-17`, design stage E2; actions updated `2026-09-18`, H1.
- **A moderator's decisions belong under the question, not beside the vote.**
  `.qrow__actions` sits below the meta line because a moderator works *down* a
  column of questions: a control that moved with the length of the text is one
  they would have to hunt for on every row. Added `2026-09-03`, building `007`.
- **The front door borrows the instrument; it does not invent a second one.**
  The landing page is `.panel`, `.chip`, `.btn` and — at its centre — the same
  `.marquee` the hall will read, because what a visitor is shown there is what
  they will be using ten seconds later. `.compare--after` is the only element
  outside the marquee allowed to look lit, and it earns it by being the half of
  the claim the page is making. Added `2026-09-03`, building `007`.
- **Legal pages get the one measure in the product.** Terms and a privacy policy
  are read rather than scanned, so `.prose` is a 68-character column with a
  paragraph rhythm instead of a grid — the only place the kit sets a measure.
  Added `2026-09-03`, building `007`.
- **Every personal screen has the same footer.** Screen supplies `.foot` to
  member, participant, authentication and public pages. Participant footers sit
  inside the shared reading measure, after the feed and composer. Every link
  opens in a separate tab so reading Privacy preserves draft and scroll state.
  Only the projector omits it: legal navigation is noise on a wall behind a
  speaker. Revised `2026-09-17`, `011` design stage B.
- **Narrow is the kit's job, not the screen's.** The host runs a room from a
  desk and moderates from a phone. The supported floor is **320px**: the bar
  keeps its brand on the first control row while trailing groups may wrap;
  a split panel stacks with the rule as a hairline, meters
  halve, and dashboard rows stack labelled count and time columns below the
  name and code. Counts stay visible on phones. Stacked forms cap their width to the containing
  column; their flex ancestors allow shrinking and their border-box inputs
  use the container's width, including the optional native Starts editor.
  Never hide horizontal overflow to make a page-width assertion pass.
  The dashboard regression measures 320/360/390px. The exploratory sweep adds
  **360×800**, alongside 390/768/1280/1920/3840: six widths instead of five,
  approximately 20% more captures per sweep. 320 stays an assertion width.
  Added `2026-08-27`, building `002`; updated in E1b, `2026-09-17`.

### Accessibility floor

`tests/unit/theme-contrast.test.ts` parses the real token CSS and measures both
sets with unrounded WCAG luminance: body/supporting/accent/status text 4.5:1,
large display text 3:1, disabled primary label 4.5:1. The actual ghost/quiet
inactive label is `--faint`, not `--mute`: dark retains the WCAG 1.4.3 inactive
control exemption (2.815:1 on panel); light is held to 3:1 (3.629:1). This is a
token-pair contract, not a claim that every opacity/composited surface passes.

The same suite now reads `kit.css` and rejects colour literals in declarations:
hex, colour functions and named palette colours. There are no literal
exceptions. `transparent` and `currentColor` carry no fixed palette colour.
With two palettes, hard-coded colours bypass the theme even when the token
contrast tests pass. Rings, washes and the pulse therefore have tokens in
every palette; the pulse's zero-alpha endpoint is `transparent`.



Focus is a 2px amber outline offset 2px, set once on `.screen` and never removed.
Every thumb target is at least `--tap` (44px). The live lamp respects
`prefers-reduced-motion` and falls back to a static ring. `--amber-text` on `--house` and
`--text` on `--panel` both clear 4.5:1.

**Readable text is `--mute` or `--text`; `--faint` is for disabled controls
and decorative glyphs** (`2026-11-07`). `--faint` measures 2.81:1 on the dark
panel and 3.63:1 on the light one, so the placeholders, question ranks, an
inline edit's empty value and the plan price's small print that used it were
unreadable to anyone who needed 4.5:1 (design review `2026-11-06`); they, the
wall's ranks, note, names, base and address now take `--mute` (5.61:1 dark,
6.23:1 light on the panel). `tests/unit/kit-floor.test.ts` lists every selector
that may still paint `--faint` and why.

**Forced colours keep every state** (`kit.css` § 27, `2026-11-07`). Windows
high contrast drops every `box-shadow` and repaints every background, and this
kit drew its control edges, the text field's focus and its selected states with
exactly those: under Chromium's forced-colours emulation a focused field showed
no focus, a cast vote looked like an uncast one and the current segment like the
others. In forced colours an inset edge becomes a `ButtonText` border, the field's
focus a `Highlight` outline, and the cast vote, the current segment and a ticked
box a `Highlight` fill under `forced-color-adjust: none`; the selected tab keeps
the only underline, data bars and lamps keep their marks, and the QR keeps its
pinned paper and ink. `tests/e2e/forced-colors.spec.ts` reads them on the real
room page under emulation, its first assertion proving the emulation is on.

**Every dialog has a close button in its head** (`2026-11-07`, the method's
rule of `2026-11-03`): `Overlay` renders the title the caller gives it beside a
44px icon-only `x` named *Close dialog*, disabled while a Server Action is in
flight. On the once-shown API token, the first press before copying shows an
inline warning that closing loses it, and a second press discards it.

---

## Invoice settings (external service client, 2026-11-16)

The existing stage 4 layout and four kit additions stay. Screens compose them
without screen-local CSS:

| Modifier/part | Component | Purpose |
|---|---|---|
| `.panel__rows` | `PanelRows` | Label/value settings; labels stack above values on phones |
| `.table--invoices` | `InvoiceTable`, `InvoiceRow` | Date, document, tabular amount and PDF/Correct; dates move above and actions below on phones |
| `.compare__line` | `CompareLine` | Label and buyer identity value in a compare column |
| `.overlay--wide` | `Overlay wide` | Two-column buyer comparison with viewport gutters and a phone stack |
| `.filters__summary`, `.filters__body` | `FilterDisclosure` | Native search disclosure with a 44px target; fields revealed when needed |
| `.profile-page`, `.profile-section`, `.profile-card` | `ProfilePage`, `ProfileSection` | Clerk's built-in page shape for our organization-profile pages: title level with the close button, label beside content, stacked at 62em (2026-11-17) |
| `.field__columns` | `FieldColumns` | Paired fields on wide screens, one column on phones |

Invoice track widths use shared Figtree ch tokens. Descriptions and buyer text
wrap; corrections use the nested panel ground and show signed changes labelled
Change, never a replacement invoice total. Reasons read Refund, Buyer details
corrected, or Corrected by us (a correction the issuer made outside the app,
contract v1.1.0). Pending has no number or PDF and says “The number and PDF appear
once issued.” With a real payment date it reads Paid followed by that date and Being
issued; without one, Invoice requested. No request date is inferred. An issued
invoice without Correct says why in a `TableMeta` line on its row (“Corrections closed
on {date}”, “Refunded, cancelled or replaced”); a pending correction keeps its chip; a
reason shared by every row (no saved details, the billing editor open) is one
`PanelNote` above the table, never repeated per row (L29). Clerk owns the
shell: native defaults, Billing, Invoices, then the existing Logo and API tokens
neighbors. The personal account invoice page was removed; both member screens
use the original UserButton.

Billing uses the native radios, fields and 44px targets. Save is primary;
Cancel, reload, refresh/retry and Edit are secondary. PDF and Correct retain boxed MonoAction controls. The VAT ID check's status uses
plain words and a named glyph without predicting tax treatment, and names no register
(the Ministry of Finance's White List for a buyer in Poland (`country` `PL`), VIES for any other; since contract 1.1.4, on the service's production since `2026-11-20`), so it is true under either. No manual VAT ID
check, registry suggestion or local VAT preview remains. The correction dialog
compares printed name/country/VAT ID with saved details and makes no financial
promise; Ask for correction is primary. An uncertain retry keeps its request ID,
across a reopen too; any answer retires it. Since contract 1.2.0 any printed buyer
field may change; a saved VAT ID whose check is `invalid`, which the issuer would not
print, offers only Close and a note to check or remove it under Billing details.
The sample banner explains development server-restart resets.

The immutable [service contract v1](../docs/contracts/invoice-service.v1.openapi.json)
also adds these jobs inside the same page:

| Job | Screen | One question | Action |
|---|---|---|---|
| Find a particular document | Invoices search | Which documents match? | Search; Clear search if empty |
| Ask for an invoice sooner | Pending invoice | Can this payment be issued sooner? | Issue now (secondary) |
| Report a missing invoice | Below the list | Is a payment missing here? | Missing an invoice? (secondary) |

Search uses the kit's native disclosure at every width to keep the initial
list compact, with number, kind and a date pair. An active search retains its
fields; No documents match offers Clear search. The date pair stacks on phones.
Issue now and Missing an invoice? are secondary (`ghost`) buttons, like every
other text button; the quiet allow-list above has no invoice exception. Their
request/retry/status stays beside the action. Neither becomes the primary;
downloads remain the list's job. Conflicts offer a secondary reload.
Only admins reach the page (`billing:manage`, owner `2026-11-18`), so it has no read-only mode. Correct is
hidden without saved details (the note above the table says so) and remains available on the last inclusive day
in Europe/Warsaw. The mock never promises or performs a timed issuance.

**Our pages in Clerk's organization profile wear its built-in page shape**
(owner, `2026-11-17`, beside screenshots of Invoices and Clerk's Billing: "I'd
use styles of built-in sections. We need "Invoices" at the top, X button on the
right, our sections below"; then "Same problem for Tokens and Org logo"). Clerk
mounts a custom page with no title, so Invoices, Organization logo and API tokens
had opened on a boxed panel whose corner sat under the close button.
`ProfilePage` gives each its menu label as the title, 17px bold and level with
the close button, with an optional intro under it; `ProfileSection` is Clerk's
section: a hairline above, a 13px medium label in an 11rem column beside the
content on the content's first line, stacked at 62em and below because Clerk
stacks its own there (992px stacked, 993 side by side, measured). `wide` keeps
the label above at every width for a table: the invoice list is the wide
Documents section, its rows in a `profile-card` with the panel's edges, as
Clerk's subscription card has. The hairline is the kit's `--line`, a little
stronger than Clerk's own, which is the text colour at about 3.5%. Pinned by
`tests/unit/profile-pages.test.ts`.

The profile navigation, mobile menu, close control and organization/account
entry points keep the 44px Clerk target additions. Mock PDFs use built-in print
fonts outside either UI theme; real PDF rendering belongs to the service.

The list counts documents, including corrections, and every correction names
the original it corrects. `CompareLine` values shrink and wrap even for an
unbroken 200-character buyer name; its label stays intact. The browser stress
capture holds this against the former amount-only line's overflow. These are
clarity and reflow fixes within the retained stage 4 layout.

## Icons

lucide, always — the app uses `lucide-react` (pinned, per the stack decision); the
artboards inline the same paths so they open with no build. Phase 1 uses:
`plus`, `check`, `arrow-up`, `pin`, `monitor`, `chevron-right`, `square`,
`trash`. `007` adds `shield-check` (moderation, everywhere it appears), `x`
(reject, and the "before" column), `undo-2` (send back to the queue), `user-x`
(ban), plus `users`, `globe`, `message-square` and `cookie` on the front door
and the cookie notice. `010` adds `more-horizontal` for the row's overflow. Size through `--icon`; never restyle a glyph.
Design stage E1 adds `download` to the console and room-menu export actions.
E2 shares each room action's glyph across both presentations: `monitor`,
`download`, `plus`, `square` and `trash`.
F1 adds `calendar` to both Starts fields through the same `Icon` primitive.
`2026-11-07` adds `hourglass` (a waiting question's gutter) and `x` in every
dialog's head.

---

## How the app consumes this

- `tokens.css` is imported once in the root layout and is the source for the
  Tailwind theme — Tailwind utilities must resolve to `var(--token)`, never to a
  literal. A hex value in a component is a review failure.
- `kit.css` is imported next; each primitive becomes a React component of the
  same name, keeping the class names. Screens compose components, not classes.
- Product fonts come from `next/font/google` (Bricolage Grotesque and Figtree),
  with no Google Fonts `<link>` or CSP change. ImageResponse has its own local
  font-file loader: it cannot consume `next/font` aliases and never fetches a
  font on a preview request.
- Invoice PDFs come from the external service. The development mock generates a
  minimal Helvetica PDF labelled “SAMPLE — not a real invoice”, without a PDF
  library or bundled fonts; the application never renders real tax documents.
- `artboards/screens.js` is the reference for markup and copy, not code to port:
  its fixtures are fixtures. `004` put the real model behind
  the same shapes — and the shapes did not move.
- Clerk Core 3 consumes `var(--token)` directly in `clerkAppearance.variables`;
  there is no JavaScript theme mirror. The replacement unit test checks every
  referenced variable against both effective CSS token sets.
- **Clerk's edges, lines and links are repainted in the kit's values**
  (`kit.css` § Clerk's edges, `2026-11-21`). Clerk mixes `colorBorder` at 7–11 %
  and uses `colorPrimary` as ink, so before this a field's edge read 1.12:1 in
  light and 1.10:1 in dark, "Continue with Google" 1.07:1, the section and row
  dividers about 1.07:1, a badge's word 2.0:1, and every amber link 1.51–1.79:1
  on white. Now a control's edge is `--line-strong`, which on Clerk's fields,
  painted over the field's own fill, reads 3.65:1 in light and 3.21:1 in dark,
  a focused field has one two-pixel `--amber-text` ring and a focused outlined
  button Clerk's four-pixel ring outside its edge in the same colour (the tag
  input's precedent: 5.93:1 light, 9.88:1 dark), a line between sections is
  `--line`, link ink is `--amber-text`, and a badge's word is `--mute`. The
  checked consent box keeps Clerk's own amber fill under its dark tick (10.4:1)
  inside the `--line-strong` edge: a `--amber-text` fill took the tick to 3.1:1
  in light. Under forced colours, where every shadow is dropped, a focused field
  or outlined button gets a `Highlight` outline. Error, warning and success
  fields keep Clerk's own coloured ring. The rules beat Clerk's by specificity
  alone, because both are unlayered; each group's comment names the Clerk
  selector it has to outrank. `tests/e2e/clerk-contrast.auth.spec.ts` reads 174
  values on the rendered DOM (sign-in, the code step, sign-up, both profiles,
  the phone drawer, Members, Invoices; 390 and 1440; both palettes; focus once
  more under forced colours) and fails on any below its floor: 3:1 for an edge,
  a focus mark or an icon that is the whole control, 4.5:1 for text, and the
  kit's own `--line` for a divider.
  The kit's own focus marks followed the next day (`2026-11-22`): the outline
  on every focusable element, button and setting box is `--amber-text` (5.39:1
  on the light page, 5.93:1 on a light panel, where `--amber` read 1.63:1 and
  1.79:1; dark unchanged, the two tokens being the same colour there), and a
  focused text field draws two pixels of it inside its edge instead of one
  `--amber` pixel (Clerk's fields draw the same two pixels outside theirs). `tests/unit/theme-contrast.test.ts` holds
  the colour of every `:focus` rule in `kit.css` to 3:1 on the page, both
  panels and `--raise` in both palettes (the token a rule names, not the
  ring's width or a later override). Under forced colours the three controls
  that keep their own palette keep their ring's token colour too, and a
  Windows theme can paint the ground any colour, so each ring is a system
  colour: `HighlightText` inside a selected segment (the token read 2.55:1 on
  light Highlight, review 013-28), `CanvasText` outside a cast vote or a
  ticked box (2.2:1 on High Contrast #1's Canvas with AskOne set to Light,
  review 013-29). `tests/e2e/forced-colors.spec.ts` requires that system
  colour and 3:1 where each ring is painted, for AskOne light and dark on a
  dark and a light system palette. A ring at a clipping edge is drawn inside:
  a segment, a choice, a table row, a disclosure's summary since review
  013-29 and a folded survey's heading since L35, whose closed panels had
  thrown their whole ring away. `tests/e2e/focus-rings.spec.ts` (the room
  page) and `focus-rings.auth.spec.ts` (the console) press Tab from the top
  at 390 and 1280 and fail on any stop whose ring is missing, under two
  pixels, transparent, faded by opacity or clipped by an ancestor, and on
  Tab coming back to an earlier stop. A control that is busy keeps its
  focus: a vote that is saving is `aria-disabled` and ignores the press,
  never `disabled`, which drops focus to the page (L35); focused, it keeps
  its full strength, because opacity dims a ring with its box (review 013-31).
- Narrow literal exceptions: QR PNG generation cannot consume CSS, so its two
  pinned constants in `src/lib/qr.ts` are tested against both QR token sets.
  `layout.tsx` needs literal browser `theme-color` metadata, pinned to the two
  `--house` values by the root-layout test. The generated Open Graph image
  also cannot consume CSS and keeps the dark brand palette; `icon.svg` is fixed
  brand artwork too, and `src/app/favicon.ico` is rendered from it by
  `node scripts/favicon.mjs` — regenerate and commit both when the mark changes.
  A standalone SVG is parsed as strict XML, so no `--` inside its comments or no
  browser draws it; `tests/e2e/landing.spec.ts` parses the served file. `clerk-appearance.ts` retains literal neutral chassis and
  screen colours for Clerk's active-device illustration, separate from its
  theme-dependent appearance variables. The stage-6 `src/` scan found no colour
  literals in `src/components/`; it left these output/metadata/illustration
  cases in place. The new no-literal guard is deliberately scoped to the kit,
  where all palette colours can resolve from CSS tokens.
- Public screens are phone-first: `room-phone.html` is the source of truth for
  the participant journey, and the desktop rendering of it is a widened phone.

### Member screens on phones (2026-09-15)

The bar keeps both theme choices and Clerk's workspace/account controls in reach. Clerk's switcher supplies the organization's name and the single entry to organization settings; there is no separate workspace-type label or settings gear. At narrow widths the switcher text remains in its menu and the duplicate plan badge hides; plan limits remain in room creation. The theme group and account group may wrap onto separate rows, with the bar growing around them. Page titles sit above wrapping host actions. Authenticated geometry tests cover the loaded Clerk controls, whose width is absent from fixture artboards.

### Surveys (011 stage 3)

The shared `Survey` panel holds the question, choices and optional aggregate
bars. Audience controls reuse `.check` labels with 44px minimum targets;
`.check--radio` changes the tick shape for single choice. A selected answer
keeps a tick and Your choice text after submission, in the reading ink: it
reports a fact, and the bars beside it are `--data-ink` (call 1). Private results provide no
count or denominator to the primitive; it never invents a total. Public bars
show percentages of respondents, stated explicitly for multiple choice.

The head, choices and foot share a left-aligned `survey__body` capped at
`--measure-survey` (600px including padding). The projector body remains uncapped:
its larger type needs the wall's width. Result numbers sit outside the track,
in a fixed-width, right-aligned Figtree column with tabular numerals. Ordinary
tracks are 9px; projector tracks are 16px. Console meter tracks retain their
3px hairline. Counts have plain `--text` ink on the panel without chip backing.
At 720px and below, ordinary cards show only the percentage in a 5ch column (`ch` is a zero's width; `100%` is 4.26ch in Figtree):
the denominator is still present as N answered in the foot. Nonzero percentages
below 1% read `<1%`; nonfull percentages above 99% read `>99%`. Both fit the 5ch column (`>99%` is 4.26ch, too wide for 4ch).
The fill uses the actual ratio, independently of the rounded label. The result's
accessible name keeps the exact vote count and speaks the percentage bounds.
Projector results retain both numbers, with 30px wall type and a 17px phone
preview at 720px and below. Multiple-choice
cards explain once, beside N answered, that percentages are of respondents.
Revised `2026-09-17`, after `011` shipped.

The console composes the same survey panel and kit fields. Mode reuses
`.tabs--segmented` with two pressed buttons, visible together inside a border
that hugs the choices. Option removal is a 44px icon beside its own field;
`FieldGroup` keeps the button outside the label. Edit is the ghost secondary
action beside Launch. Existing `More` confirmation handles draft deletion;
on open rooms a closed survey's menu offers “Duplicate as a draft in this room”.
New survey is outlined in the panel head; Launch is amber only when enabled.
Drafts never display counts, percentage bars or an answered total.

**The console folds what is not live** (owner, `2026-11-07`, design review
call 3: the open console was 4,900px at 1280 and 6,149px on a phone). Closed
and draft surveys on the console and in the closed room's Report are one line
each — a chevron, the kind chip, the question and, once there are results,
*N answered* — that opens on demand; a native `<details>`, so it needs no
script and a refresh leaves it as the host left it. A live survey stays open,
because the room is answering it; a draft being edited stays open. **A
rating's distribution reads across one row** wherever it is not the wall and
not being answered: a column per score, its share above, the score below, the
end labels under the ends, each column one `role="img"` named *4: 2 votes,
20%* (with *, your choice* on a participant's own). The wall keeps its rows at
the back-of-the-hall size; a participant answering still picks from a list.
**On a phone the console is one section at a time**: under the room's state
panel, a *Console section* segment group — Questions, Surveys, Settings on an
open room; Report, Questions, Settings on a closed one; a section the room
does not have is not offered — shows one section; choosing Settings also opens
its disclosure. The console's polling keeps the chosen segment; a reload, or
a room that opens or closes under the console, starts on its first section.
Wider than the phone layout there are no segments and every section stands as
before.
The audience card precedes the Q&A feed; `.survey--large` scales the
same structure for the projector above its five questions. Text wraps within
the panel on phones; browser specs assert 390px bounds and choice target size.


