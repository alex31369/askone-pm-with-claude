import { SLIDES_COPY as copy } from "./google-slides-copy";
import type { ZoomRoomSummary } from "./zoom-host";

export const SLIDES_EVENTS_PATH = "/api/slides/events";
export const DRIVE_FILE_SCOPE = "https://www.googleapis.com/auth/drive.file";
type Widget = Record<string, unknown>;
type Button = Record<string, unknown>;
type Section = { header?: string; collapsible?: boolean; uncollapsibleWidgetsCount?: number; widgets: Widget[] };
export type SlidesCard = { name: string; header: { title: string; subtitle?: string; imageUrl: string; imageType: "SQUARE"; imageAltText: string }; sections: Section[] };
export type SlidesCardContext = { origin: string; requestId: string; localTime: string; room: ZoomRoomSummary | null; retainedCount: number; notice?: string };
export const escapeCardText = (value: string) => value.replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]!);

// Google renders the card in its own font, shapes and outline blue; we choose
// structure, the header mark, filled colours and grey fine print. One filled
// action per state in AskOne amber (#FFB338, `--amber`: Google picks the label
// colour for contrast, and dark ink measures 10.4:1 on it); Close is red and
// alone in its section, like the meeting panels.
const PRIMARY = { red: 1, green: 0.702, blue: 0.22, alpha: 1 };
const DANGER = { red: 0.851, green: 0.188, blue: 0.145, alpha: 1 };
const text = (value: string): Widget => ({ textParagraph: { text: escapeCardText(value) } });
/** `html` is already escaped. Secondary text: #5f6368 is 6.3:1 on white. */
const fine = (html: string): Widget => ({ textParagraph: { text: `<font color="#5f6368">${html}</font>` } });
const anchor = (label: string, url: string) => `<a href="${escapeCardText(url)}">${escapeCardText(label)}</a>`;
const buttons = (...items: Button[]): Widget => ({ buttonList: { buttons: items } });
const filled = (button: Button, color = PRIMARY): Button => ({ ...button, color });
const link = (label: string, url: string): Button => ({ text: label, onClick: { openLink: { url, openAs: "FULL_SIZE" } } });
function action(origin: string, label: string, name: string, parameters: Record<string, string> = {}, dynamic = false): Button {
  return { text: label, onClick: { [dynamic ? "openDynamicLinkAction" : "action"]: {
    function: new URL(SLIDES_EVENTS_PATH, origin).href,
    parameters: Object.entries({ action: name, ...parameters }).map(([key, value]) => ({ key, value })), loadIndicator: "SPINNER",
  } } };
}
const card = (origin: string, header: { title: string; subtitle?: string }, sections: Section[]): SlidesCard => ({ name: "askone-slides",
  header: { ...header, imageUrl: new URL("/meet-logo.png", origin).href, imageType: "SQUARE", imageAltText: "AskOne" },
  sections: sections.filter(section => section.widgets.length) });

/** The legal line beside every button that can create a room (owner, L1):
 * consent with its two documents linked inline, then the shared identity and
 * lifetime claims, led by "no account" where nothing above says it. */
function startTerms(origin: string, noAccount: boolean): Widget {
  const consent = escapeCardText(copy.consent)
    .replace(copy.terms, anchor(copy.terms, new URL("/terms", origin).href))
    .replace(copy.privacy, anchor(copy.privacy, new URL("/privacy", origin).href));
  return fine([...(noAccount ? [copy.noAccount] : []), consent, copy.identity, copy.lifetime]
    .map(part => part === consent ? part : escapeCardText(part)).join(" "));
}

export function slidesHomeCard(ctx: SlidesCardContext): SlidesCard {
  const { origin, room, requestId } = ctx;
  const notice = ctx.notice ? [text(ctx.notice)] : [];
  const start = (label: string) => action(origin, label, "start", { requestId, localTime: ctx.localTime });
  const more: Widget[] = [];
  if (ctx.retainedCount) more.push(buttons(action(origin, copy.keep, "keep", {}, true)), fine(escapeCardText(copy.keepLifetime)));
  more.push(buttons(link(copy.guide, new URL("/docs/slides", origin).href)));
  const moreSection: Section = { header: copy.more, collapsible: true, uncollapsibleWidgetsCount: 0, widgets: more };

  if (room?.status !== "open") {
    const last: Widget[] = room ? [{ decoratedText: { topLabel: copy.lastRoom, text: escapeCardText(copy.summary(room.name, room.code)),
      bottomLabel: copy.questions(room.questionCount), wrapText: true,
      onClick: { openLink: { url: new URL(`/r/${room.code}`, origin).href, openAs: "FULL_SIZE" } } } }] : [];
    return card(origin, { title: copy.title }, [
      { widgets: [...notice, text(`${copy.intro} ${copy.noAccount}`), ...last, buttons(filled(start(copy.start))), startTerms(origin, false)] },
      moreSection,
    ]);
  }

  const audience = new URL(`/r/${room.code}`, origin);
  // Header fields may not be formatted text, so they carry only fixed copy and
  // the [A-Z0-9] code; a room name appears only in escaped formatted text.
  return card(origin, { title: copy.open, subtitle: copy.code(room.code) }, [
    { widgets: [...notice,
      { decoratedText: { topLabel: copy.audienceLink, text: `<b>${escapeCardText(audience.host + audience.pathname)}</b>`,
        bottomLabel: copy.questions(room.questionCount), wrapText: true, startIcon: { knownIcon: "MULTIPLE_PEOPLE" },
        onClick: { openLink: { url: audience.href, openAs: "FULL_SIZE" } }, button: action(origin, copy.refresh, "home") } },
      buttons(filled(action(origin, copy.admin, "admin", {}, true)), link(copy.wall, new URL(`/r/${room.code}/projector`, origin).href)),
      fine(escapeCardText(copy.secondScreen)),
    ] },
    { header: copy.joinSection, widgets: [fine(escapeCardText(copy.joinIntro)),
      buttons(action(origin, copy.insert, "insert", { code: room.code, requestId }), action(origin, copy.update, "update", { code: room.code }))] },
    { widgets: [buttons(filled(action(origin, copy.close, "close-confirm", { code: room.code }), DANGER))] },
    { ...moreSection, widgets: [buttons(start(copy.startNew)), startTerms(origin, true), ...more] },
  ]);
}

export function slidesConfirmCard(origin: string, room: ZoomRoomSummary, requestId: string, replacing: boolean, localTime = "00:00"): SlidesCard {
  return card(origin, { title: replacing ? copy.replaceTitle : copy.closeTitle }, [{ widgets: [
    text(replacing ? copy.replaceWarning(room.name, room.questionCount) : copy.closeWarning(room.name, room.questionCount)),
    // First button keeps the current room. No destructive action is a default.
    buttons(action(origin, copy.keepOpen, "home"), filled(action(origin, replacing ? copy.replace : copy.close, replacing ? "start" : "close", {
      code: room.code, requestId, confirmRoomId: room.id, localTime,
    }), DANGER)),
  ] }]);
}

/** Homepage/grant returns a bare RenderActions push. A button returns a
 * SubmitFormResponse wrapper, updating in place so stale confirmations cannot
 * remain underneath a later room's card. */
export function renderSlidesCard(value: SlidesCard, initial = false) {
  const renderActions = { action: { navigations: [initial ? { pushCard: value } : { updateCard: value }] } };
  return initial ? renderActions : { renderActions };
}
export function slidesLinkResponse(url: string) {
  return { renderActions: { action: { link: { url, openAs: "FULL_SIZE" } } } };
}
/** ProtoJSON camelCase, matching Google's working HTTP Cloud Run codelab. */
export function slidesFileGrantResponse() {
  return { renderActions: { hostAppAction: { editorAction: { requestFileScopeForActiveDocument: {} } } } };
}
