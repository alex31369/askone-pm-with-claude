import { ANONYMOUS_HOST_IDENTITY_NOTE, ANONYMOUS_HOST_NO_ACCOUNT } from "./anonymous-host-copy";
import { ZOOM_CLOSED_RETENTION_SECONDS, ZOOM_LIFETIME_SENTENCE } from "./zoom-policy";

/** All Slides card/slide sentences live here; shared host claims stay shared. */
export const SLIDES_COPY = {
  title: "Live Q&A",
  intro: "Your audience asks from their phones and votes for the questions they want answered. AI reviews each question before it appears.",
  noAccount: ANONYMOUS_HOST_NO_ACCOUNT,
  identity: ANONYMOUS_HOST_IDENTITY_NOTE.meet,
  lifetime: ZOOM_LIFETIME_SENTENCE,
  consent: "By starting, you accept the Terms and Privacy Policy.",
  terms: "Terms", privacy: "Privacy Policy", guide: "Slides guide", more: "More",
  open: "Q&A is open", lastRoom: "Last Q&A · closed", audienceLink: "Audience link",
  closed: "This Q&A is closed or expired. Start a new one for your next session.",
  summary: (name: string, code: string) => `${name} · ${code}`,
  code: (code: string) => `Code ${code}`,
  questions: (count: number) => `${count} ${count === 1 ? "question" : "questions"}`,
  start: "Start Q&A", startNew: "Start a new Q&A", replace: "Close it and start a new Q&A", keepOpen: "Keep it open",
  replaceTitle: "Start a new Q&A?", closeTitle: "Close this Q&A?",
  joinSection: "Join slide",
  joinIntro: "Puts the room’s code, link and QR code on a slide for your audience.",
  insert: "Insert a join slide", update: "Update join slides", close: "Close room",
  // The console’s name for the same tab (`ROOM_ACTIONS`), pinned by the runtime
  // suite; not "Presenter view", which is Slides’ own speaker-notes window.
  wall: "Open projector", admin: "Moderate questions", keep: "Keep your rooms", refresh: "Refresh",
  secondScreen: "Approve questions and run surveys in a new tab. Open it before you present: this sidebar closes during the slideshow.",
  adminLink: "Open host controls", keepLink: "Sign up to keep your rooms",
  keepLifetime: "Opens in your browser. Sign in or create an account, then confirm to keep all your rooms.",
  limited: "The daily limit for rooms started without an account is reached. Try again after midnight UTC, or start rooms with an AskOne account.",
  retry: "AskOne could not finish that. Refresh and try again.",
  deckFailed: "Your room is open, but its join slides could not be updated. Select Update join slides and try again before presenting.",
  deckGrant: "To update this presentation’s join slides, select Update join slides and allow access to this file. Existing slides may still show an older room.",
  grant: "Allow access to this presentation, then select Insert a join slide or Update join slides again. AskOne changes only its own join objects.",
  fileReady: "Presentation access is ready. Select Insert a join slide or Update join slides to change this deck.",
  noSlides: "No AskOne join slides were found. Select Insert a join slide to add one.",
  updated: (count: number) => `Updated ${count} AskOne join slide${count === 1 ? "" : "s"}.`,
  inserted: "Join slide inserted. All AskOne join slides in this presentation now use this room.",
  replaceWarning: (name: string, count: number) => `This closes “${name}”. It has ${count} ${count === 1 ? "question" : "questions"}. The questions stay readable, and nobody can ask or vote there after it closes.`,
  closeWarning: (name: string, count: number) => `Close “${name}”? Nobody can ask or vote after you close it. Its ${count} ${count === 1 ? "question stays" : "questions stay"} readable for ${ZOOM_CLOSED_RETENTION_SECONDS / 86400} days unless you keep the room.`,
  joinTitle: "Ask a question",
  joinHint: "Scan to join · No account needed",
} as const;
