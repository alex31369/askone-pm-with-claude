import { PanelNote } from "@/components/kit";

/** An address as people type it: this request's origin with the scheme
 *  dropped, then the path. */
const address = (origin: string, path: string) => `${origin.replace(/^https?:\/\//, "")}${path}`;

/** Privacy and Terms, as addresses to read or type rather than links: inside
 *  Zoom a link opens nothing, and the policies must still be reachable from
 *  the panel (owner, `2026-10-06`). Every meeting toolbar and panel footer. */
export function MeetingLegal({ origin }: { origin: string }) {
  // Each label stays with its address: the line may break only between the two.
  return <PanelNote><span className="address">Privacy: {address(origin, "/privacy")}</span> · <span className="address">Terms: {address(origin, "/terms")}</span></PanelNote>;
}

/** The other pages of ours a meeting panel sends people to. They were the
 *  panel's last two new-tab links, "Sign up for AskOne ↗" and "Choose a room
 *  in the console ↗", and inside Zoom both opened nothing (owner,
 *  `2026-10-06`). Text, as Privacy and Terms are, rather than the copy
 *  control: these are short pages the reader opens for themselves, not links
 *  handed to somebody else. One object, so the panels and their tests read
 *  the same words. */
export const MEETING_PAGES = {
  signUp: { lead: "Sign up at", path: "/sign-up" },
  console: { lead: "Choose a room in your console:", path: "/rooms" },
} as const;

/** Only the address is the token that must not break (`.address`). Privacy
 *  and Terms keep their one-word labels inside it; this lead is a sentence,
 *  too long to share one unbreakable line on a 320px panel. */
export function MeetingPage({ origin, page }: { origin: string; page: keyof typeof MEETING_PAGES }) {
  const { lead, path } = MEETING_PAGES[page];
  return <PanelNote>{lead} <span className="address">{address(origin, path)}</span></PanelNote>;
}
