import { describe, expect, it, vi } from "vitest";

import MeetDocsPage, { metadata } from "@/app/docs/meet/page";
import ZoomDocsPage from "@/app/docs/zoom/page";
import PrivacyPage from "@/app/privacy/page";
import robots from "@/app/robots";
import {
  MEET_HOST_COOKIE_MAX_AGE, MEET_SIGN_IN_MESSAGES, OUTSIDE_MEET, ZOOM_HANDOFF_MAX_AGE, ZOOM_HOST_COOKIE_MAX_AGE,
  ZOOM_KEEP_ACTION,
} from "@/lib/zoom-policy";
import { bolded, headings, links, markup, normalise, source, text } from "./support/docs";

/* `/docs/meet`, the Google Meet add-on's guide (2026-10-09). Like the Zoom
 * guide it repeats the panel's control names in prose, which is what a rename
 * sweep misses, so every quoted control and message is
 * pinned against the file that renders it, and every claim with a source of
 * truth is held to that source: the durations to the policy constants, the
 * room's cap to the SQL that creates it, the scopes to the integration record,
 * and what Meet is asked to the bridge that asks it. */

const html = markup(MeetDocsPage);
const guide = text(html);

const MEET_START_PANEL = source("src/components/screens/MeetStartPanel.tsx");
const EMBED_SESSION = source("src/components/screens/EmbedSession.tsx");
const ZOOM_HOST_PANEL = source("src/components/screens/ZoomHostPanel.tsx");
const ZOOM_LINK_OUT = source("src/components/screens/ZoomLinkOut.tsx");
const ROOM_PAGE = source("src/components/screens/RoomPage.tsx");
const HOST_HANDOFF_PAGE = source("src/app/h/page.tsx");
const EMBED_ACTIONS = source("src/app/embed/zoom/actions.ts");
const ACTIONS = source("src/app/actions.ts");
const ZOOM_POLICY = source("src/lib/zoom-policy.ts");
const EMBED_BRIDGE = source("src/lib/embed-bridge.ts");

/** Each control or message the guide names, beside the file that renders it. */
const QUOTED: ReadonlyArray<readonly [string, string]> = [
  ["AskOne in Google Meet", MEET_START_PANEL],
  ["Sign in with Google", MEET_START_PANEL],
  ["Or join one", MEET_START_PANEL],
  ["Start Q&A", ZOOM_HOST_PANEL],
  ["Approve", ZOOM_HOST_PANEL],
  ["Hide", ZOOM_HOST_PANEL],
  ["Close room", ZOOM_HOST_PANEL],
  ["Keep it open", ZOOM_HOST_PANEL],
  ["Start a new Q&A", ZOOM_HOST_PANEL],
  ["Change room", ZOOM_HOST_PANEL],
  ["Get admin link", ZOOM_HOST_PANEL],
  ["Admin link", ZOOM_HOST_PANEL],
  [ZOOM_KEEP_ACTION, ZOOM_POLICY],
  ["New link", ZOOM_LINK_OUT],
  ["Open host controls", HOST_HANDOFF_PAGE],
  ["Present the wall to everyone", EMBED_SESSION],
  ["Shared with the call", EMBED_SESSION],
  ["Room code or link", EMBED_SESSION],
  ["Open room", EMBED_SESSION],
  ["Start activity for everyone", EMBED_SESSION],
  ["Back to start", EMBED_SESSION],
  ["Enter a six-character room code or an AskOne room link.", EMBED_SESSION],
  ["Sharing did not finish. Check the meeting's sharing permissions and try again.", EMBED_SESSION],
  ["Reload AskOne in your meeting to restore access to your rooms. Cookies let us recognize them.", EMBED_ACTIONS],
  ["Ask", ROOM_PAGE],
  ["Turn cookies on to join this room.", ROOM_PAGE],
  ["This room isn't open.", ACTIONS],
  ["This room hasn't opened yet.", ACTIONS],
  [OUTSIDE_MEET, ZOOM_POLICY],
];

/** Bold that is emphasis or a claim rather than a control. */
const EMPHASIS = [
  "Google Meet on the web",
  "No AskOne account is needed for Start Q&A.",
  "all",
  "30 days after the room is closed",
  "Your Google sign-in, and only its identifier.",
  "No meeting content or identifier is stored.",
  "Participants stay anonymous.",
  "One value passes through Meet.",
  "Rooms kept in an AskOne organization remain there when you remove the add-on.",
  "No Google prompt appears.",
  "The panel shows a closed room and none of your host controls.",
  'If the panel says "Turn cookies on to join this room."',
];

describe("the Meet guide quotes controls the product still renders", () => {
  it.each(QUOTED)("still renders %j", (quoted, file) => {
    expect(guide).toContain(normalise(quoted));
    expect(normalise(file).replace(/&apos;/g, "'")).toContain(normalise(quoted));
  });

  it("quotes each sign-in message the panel can show, from the module the panel reads", () => {
    for (const [key, message] of Object.entries(MEET_SIGN_IN_MESSAGES)) {
      expect(guide, key).toContain(normalise(message));
      expect(MEET_START_PANEL, key).toContain(`MEET_SIGN_IN_MESSAGES.${key}`);
    }
    expect(EMBED_SESSION).toContain('vendor === "meet" ? OUTSIDE_MEET : OUTSIDE_ZOOM');
  });

  it("pins every bold phrase", () => {
    // The shared retention statement carries its own bold and is pinned by
    // `zoom-legal-agreement.test.ts`; the guide's own bold is pinned here.
    const own = html.replace(/<p data-retention="anonymous-zoom">[\s\S]*?<\/p>/, "");
    expect(own.length).toBeLessThan(html.length); // the statement was found and set aside
    const pinned = new Set([...QUOTED.map(([quoted]) => normalise(quoted)),
      ...Object.values(MEET_SIGN_IN_MESSAGES).map(normalise), ...EMPHASIS]);
    const unpinned = bolded(own).map(phrase => phrase.replace(/^"(.*)"$/, "$1")).filter(phrase => !pinned.has(phrase));
    expect(unpinned).toEqual([]);
  });
});

describe("the Meet guide covers adding, using and removing, in that order", () => {
  it("has the headings a listing reviewer reads, and ends with Support", () => {
    const order = headings(html).filter(([level]) => level === 2).map(([, title]) => title);
    expect(order).toEqual([
      "Before you start", "Adding the add-on", "Using it during a call", "What the add-on can and cannot see",
      "Removing the add-on", "Deleting your data", "If something is not working", "Support",
    ]);
  });

  it("points at the Zoom guide before its first section, and the Zoom guide points back", () => {
    // One short line at the top of each, so a reader on the wrong platform's
    // page is one click from the right one.
    const meetTop = html.slice(0, html.indexOf("<h2>"));
    expect(text(meetTop)).toMatch(/Using Zoom\? See AskOne for Zoom ?\./);
    expect(links(meetTop)).toContain("/docs/zoom");
    const zoom = markup(ZoomDocsPage);
    const zoomTop = zoom.slice(0, zoom.indexOf("<h2>"));
    expect(text(zoomTop)).toMatch(/Using Google Meet\? See AskOne for Google Meet ?\./);
    expect(links(zoomTop)).toContain("/docs/meet");
  });

  it("removes the add-on the way Google documents, and says what removal does not do", () => {
    const removal = html.slice(html.indexOf("<h2>Removing the add-on</h2>"), html.indexOf("<h2>Deleting your data</h2>"));
    expect(links(removal)).toContain("https://workspace.google.com/marketplace/myapps");
    expect(text(removal)).toContain("select Uninstall, then confirm with Uninstall App");
    expect(text(removal)).toMatch(/Rooms kept in an AskOne organization remain/);
    expect(text(removal)).toMatch(/Temporary rooms.*automatic closure and deletion/);
    expect(text(removal)).toContain("only an administrator can remove it");
  });
});

describe("the Meet guide's facts come from their sources", () => {
  it("states the sign-in lifetime and the admin link's from the policy constants", () => {
    expect(MEET_HOST_COOKIE_MAX_AGE / 86400).toBe(30);
    expect(guide).toContain(`for ${MEET_HOST_COOKIE_MAX_AGE / 86400} days, and opening the add-on renews that`);
    // The renewal is real: a full load of the Meet panel re-signs the cookie.
    expect(source("src/lib/zoom-host-cookie.ts")).toContain('request.nextUrl.pathname !== "/embed/meet"');
    expect(guide).toContain(`within ${ZOOM_HANDOFF_MAX_AGE / 60} minutes, and gives that browser your host controls for ${ZOOM_HOST_COOKIE_MAX_AGE / 3600} hours`);
    // The admin link signs the second browser in with the Zoom-path host cookie, whose life that is.
    expect(source("src/lib/zoom-host.ts")).toContain("(await cookies()).set(ZOOM_HOST_COOKIE, signZoomHostCookie(redeemed.userHash, env().PARTICIPANT_COOKIE_SECRET), zoomHostCookieOptions)");
  });

  it("gives the room's cap and moderation from the SQL that creates it", () => {
    const sql = source("supabase/migrations/20261003120000_anonymous_room_lifetime.sql");
    expect(sql).toContain("'Q&A, ' || p_local_time,'open',v_now,100,true,'ai'");
    expect(guide).toContain("It allows up to 100 participants and always uses AI moderation.");
    expect(guide).toContain("a name based on your local start time");
  });

  it("names the scopes the listing requests, and the code asks for none", () => {
    expect(guide).toContain("These are the sign-in scopes openid , userinfo.email and userinfo.profile . Meet needs only these sign-in permissions.");
    expect(guide).toContain("The same add-on also works in Google Slides");
    // Google's library is initialized with a client ID and a nonce, never a scope.
    const client = source("src/lib/google-identity-client.ts");
    expect(client).toContain("client_id: string;");
    expect(client).not.toMatch(/\bscope\b/);
  });

  it("keeps only the token's subject, as the verifier returns it", () => {
    const verifier = source("src/lib/google-id-token.ts");
    expect(verifier).toContain("export type GoogleIdentity = { subject: string; expiresAt: number };");
    // Closing the object here matters: a projection that adds email/name must fail.
    expect(verifier).toContain("({ subject: claims.sub, expiresAt: claims.exp * 1000 })");
    expect(guide).toContain("keeps a keyed hash of the identifier, never the identifier itself; it discards your email address, name and picture");
  });

  it("asks Meet only for the activity, never for the meeting or its people", () => {
    // What the bridge calls is the whole of what AskOne asks Meet.
    expect(EMBED_BRIDGE).toContain("await client.startActivity({");
    expect(EMBED_BRIDGE).toContain("additionalData: JSON.stringify({ version: 1, code })");
    expect(EMBED_BRIDGE).not.toContain("getMeetingInfo");
    expect(guide).toContain("AskOne does not ask Meet which meeting it is in or who is in the call.");
    expect(guide).toContain("two AskOne addresses, the wall and the room, and the room's public code");
  });
});

describe("the Meet guide agrees with the privacy policy", () => {
  const privacy = text(markup(PrivacyPage));

  it("makes the same 30-day claim, and the same admission about the sweep", () => {
    expect(privacy).toContain("30 days");
    expect(guide).toContain("30 days after the room is closed");
    expect(privacy).toMatch(/sweeps expired organization rooms is not running yet/);
    expect(guide).toMatch(/sweeps expired organization rooms is not running yet/);
    expect(privacy).toContain("delete on request");
    expect(guide).toContain("delete on request");
  });

  it("describes the Google sign-in as the policy does", () => {
    expect(privacy).toContain("We use only the identifier");
    expect(privacy).toContain("In Meet, Google gives us no access or refresh token, we call no Google API on your behalf");
    expect(guide).toContain("Google gives AskOne no access token, AskOne calls no Google API on your behalf");
    expect(privacy).toContain("not read your meetings, calendar or contacts");
    expect(guide).toContain("does not read your meetings, calendar or contacts");
  });

  it("only tells the reader to ask where there is somewhere to ask", async () => {
    // Both branches of the optional contact address, whatever this machine has
    // set (the harness-default trap, the testing policy; `docs-zoom.test.ts`).
    const render = async (email: string) => {
      vi.resetModules();
      vi.stubEnv("NEXT_PUBLIC_LEGAL_CONTACT_EMAIL", email);
      const mod = await import("@/app/docs/meet/page");
      return text(markup(mod.default));
    };
    try {
      const unconfigured = await render("");
      expect(unconfigured).toContain("Write to the postal address under Support and we will.");
      expect(unconfigured).not.toContain("Ask us at");
      const configured = await render("legal@example.test");
      expect(configured).toContain("Ask us at legal@example.test and we will.");
    } finally {
      vi.unstubAllEnvs();
      vi.resetModules();
    }
  });
});

describe("the Meet guide is an integration page like the Zoom guide", () => {
  it("declares its own canonical and no openGraph key", () => {
    expect(metadata.title).toBe("AskOne for Google Meet");
    expect(metadata.alternates?.canonical).toBe("/docs/meet");
    expect(metadata.openGraph).toBeUndefined();
  });

  it("is crawlable although it is not in the sitemap", () => {
    const { rules } = robots();
    const rule = Array.isArray(rules) ? rules[0] : rules;
    expect(rule.allow).toBe("/");
    const disallowed = [rule.disallow ?? []].flat();
    expect(disallowed.length).toBeGreaterThan(0); // prove the list is real before asserting absence
    expect(disallowed.some(path => "/docs/meet".startsWith(path))).toBe(false);
  });
});
