import { describe, expect, it } from "vitest";
import SlidesDocsPage, { metadata } from "@/app/docs/slides/page";
import MeetDocsPage from "@/app/docs/meet/page";
import ZoomDocsPage from "@/app/docs/zoom/page";
import SupportPage from "@/app/support/page";
import InviteParticipantsPage from "@/app/docs/invite-participants/page";
import PrivacyPage from "@/app/privacy/page";
import { DOCS_INTEGRATIONS } from "@/lib/docs";
import { SLIDES_COPY } from "@/lib/google-slides-copy";
import { LEGAL_UPDATED } from "@/lib/legal";
import { MARKETPLACE_LISTINGS } from "@/lib/marketplace";
import { ZOOM_HANDOFF_MAX_AGE } from "@/lib/zoom-policy";
import { bolded, headings, links, markup, normalise, source, text } from "./support/docs";

const html = markup(SlidesDocsPage);
const guide = text(html);
const privacyHtml = markup(PrivacyPage);
const privacy = text(privacyHtml);
const sidebar = source("src/lib/google-slides-cards.ts");
const handler = source("src/lib/google-slides.ts");

describe("the Slides guide names the controls the sidebar renders", () => {
  const controls = ["title", "start", "startNew", "keepOpen", "replace", "insert", "update", "wall", "admin", "close", "keep"] as const;
  it.each(controls)("quotes %s from the shared copy", key => {
    expect(guide).toContain(normalise(SLIDES_COPY[key]));
    expect(sidebar).toContain(`copy.${key}`);
  });

  it("quotes the browser handoff confirmation and its actual lifetime", () => {
    expect(guide).toContain(SLIDES_COPY.adminLink);
    expect(source("src/app/h/page.tsx")).toContain(SLIDES_COPY.adminLink);
    expect(guide).toContain(`works once, within ${ZOOM_HANDOFF_MAX_AGE / 60} minutes`);
    expect(guide).toContain("never put it in the deck or audience chat");
  });

  it("has no unpinned bold control outside the shared retention statement", () => {
    const own = html.replace(/<p data-retention="anonymous-zoom">[\s\S]*?<\/p>/, "");
    expect(own.length).toBeLessThan(html.length);
    const allowed = new Set([...controls.map(key => normalise(SLIDES_COPY[key])), SLIDES_COPY.adminLink]);
    expect(bolded(own).filter(value => !allowed.has(value))).toEqual([]);
  });
});

describe("the Slides guide describes the implemented scope and lifecycle", () => {
  it("covers install, use, removal and Support in order", () => {
    expect(headings(html).filter(([level]) => level === 2).map(([, title]) => title)).toEqual([
      "Before you start", "Adding the add-on", "Start Q&A", "Insert or update a join slide",
      "Present and manage the room", "Keep your rooms", "What AskOne accesses",
      "Removing the add-on and deleting data", "If something is not working", "Support",
    ]);
    expect(links(html)).toContain(MARKETPLACE_LISTINGS.meet.url);
    expect(links(html)).toContain("https://workspace.google.com/marketplace/myapps");
    expect(guide).toContain("Meet and Slides use the same AskOne installation");
    expect(guide).toContain("inserted remain part of your presentation");
  });

  it("says grant alone edits nothing and the user repeats the chosen action", () => {
    expect(guide).toContain("you can start Q&A without that access");
    expect(guide).toContain("After granting access, select the action again");
    expect(handler).toContain('const action = params.action ?? "home"');
    expect(handler).toContain('if (action === "home") return home()');
  });

  it("qualifies automatic updates by the grant, and gives a retry after failure", () => {
    expect(guide).toContain("if you have already granted access");
    expect(guide).toContain("Without that grant, the room still starts");
    expect(guide).toContain("If the room started but the slide update failed");
    expect(guide).toContain("Other presentations are never updated in the background");
    expect(guide).toContain("Slides you duplicate yourself may no longer be recognised");
    expect(handler).toContain("if (!canWriteDeck(event)) return home(copy.deckGrant, room)");
    expect(handler).toMatch(/catch \(error\) \{\s+console\.error\("slides-addon deck update failed"[^}]*\);\s+return home\(copy\.deckFailed, room\);/);
  });

  it("explains presentation mode and the shared Meet workspace", () => {
    expect(guide).toContain("does not keep the add-on sidebar available during slideshow presentation");
    expect(guide).toContain("same Google account in AskOne for Meet and Slides to find the same rooms");
    expect(guide).toContain("all surviving rooms in the shared Meet and Slides workspace");
    expect(guide).toContain("retention also applies to every room started in Google Slides");
  });
});

describe("the Slides guide agrees with the privacy inventory", () => {
  it("discloses transient Google metadata and tokens, no deck storage, and Limited Use", () => {
    const section = privacy.slice(privacy.indexOf("If you use AskOne in Google Slides"), privacy.indexOf("Cookies"));
    expect(section.length).toBeGreaterThan(100);
    for (const claim of ["keyed hash", "same anonymous workspace", "temporary OAuth access token",
      "We do not store presentation identifiers, titles, deck contents, identity tokens or access tokens",
      "receive no refresh token", "No presentation data is sent to our AI moderation provider",
      "including the Limited Use requirements"]) expect(section).toContain(claim);
    for (const claim of ["keeps a keyed hash", "a temporary access token", "stores neither",
      "title Google sends is discarded", "Presentation data is never sent to AI moderation"]) expect(guide).toContain(claim);
    expect(links(privacyHtml)).toContain("https://developers.google.com/terms/api-services-user-data-policy");
    expect(LEGAL_UPDATED).toBe("21 November 2026");
    expect(privacy).toContain("Google Meet, Google Slides or ChatGPT");
  });

  it("is registered with its metadata, and is linked beside the Meet guide", () => {
    const registered = DOCS_INTEGRATIONS.find(entry => entry.href === "/docs/slides")!;
    expect(registered.sitemap).toBe(false);
    expect(metadata.title).toBe(registered.title);
    expect(metadata.description).toBe(registered.summary);
    expect(metadata.alternates?.canonical).toBe(registered.href);
    for (const page of [MeetDocsPage, ZoomDocsPage, SupportPage, InviteParticipantsPage]) {
      expect(links(markup(page))).toContain(registered.href);
    }
  });
});
