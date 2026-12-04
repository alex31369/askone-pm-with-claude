import { OUTSIDE_ZOOM } from "@/lib/zoom-policy";
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import ZoomDocsPage, { metadata } from "@/app/docs/zoom/page";
import PrivacyPage from "@/app/privacy/page";
import { ZOOM_CAPABILITIES } from "@/lib/embed-bridge";
import robots from "@/app/robots";
import sitemap from "@/app/sitemap";

/* The Zoom Marketplace listing points at `/docs/zoom`, so this page is the one
 * surface where a control's name is repeated outside the screen that renders
 * it. A rename sweep searches for the control, and prose is exactly what such
 * a sweep misses: the guide would go on describing buttons
 * that no longer exist, in front of a reviewer, with every other suite green.
 *
 * So the pins below are a bidirectional registry rather than a set of literals
 * — every sentence the guide puts in quotation marks must be a string the
 * product still renders, read from the source that renders it. They are
 * positive on purpose: an absence assertion would pass forever against a
 * string no longer anywhere in the tree. */

const source = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");
const EMBED_SESSION = source("src/components/screens/EmbedSession.tsx");
const ZOOM_HOST_PANEL = source("src/components/screens/ZoomHostPanel.tsx");
const ZOOM_POLICY = source("src/lib/zoom-policy.ts");
const ZOOM_LINK_OUT = source("src/components/screens/ZoomLinkOut.tsx");
const HOST_HANDOFF_PAGE = source("src/app/h/page.tsx");
const EMBED_BRIDGE = source("src/lib/embed-bridge.ts");
const ROOM_PAGE = source("src/components/screens/RoomPage.tsx");
const ACTIONS = source("src/app/actions.ts");

/** Prose quoting a UI string may differ from it typographically — the guide
 *  writes `&rsquo;` where `EmbedSession.tsx` types `'`. Normalise the
 *  typography and pin the words: a reworded control must fail, a curly
 *  apostrophe must not.
 *
 *  Deliberately does not strip tags. A control's name is as likely to live in
 *  a JSX attribute as in a text node — `<FieldGroup label="Room code or link">`
 *  is the whole caption, and a tag-stripping helper deletes it and reports the
 *  product no longer renders a string it renders on every panel. */
const normalise = (value: string) =>
  value
    .replace(/&mdash;/g, "—").replace(/&middot;/g, "·").replace(/&amp;/g, "&")
    .replace(/&rsquo;|&lsquo;|[‘’]/g, "'")
    .replace(/&ldquo;|&rdquo;|[“”]/g, '"')
    .replace(/\s+/g, " ");

/** The rendered page, as a reader gets it: tags gone, typography levelled. */
const rendered = (node: Parameters<typeof createElement>[0]) =>
  normalise(renderToStaticMarkup(createElement(node)).replace(/<[^>]*>/g, " "));

const guide = rendered(ZoomDocsPage);

/** Each quoted string, beside the file that must still contain it.
 *
 *  Pinning the words is not pinning the claim (round 39). The guide's
 *  troubleshooting list originally explained `NO_ROOM` as a prepared or closed
 *  room, and this registry agreed with it, because the words were in
 *  `actions.ts` either way. They are three separate states with three separate
 *  strings — an unrecognised code, a prepared room, a closed room that loads
 *  and says so — so all three are held here, and the guide tells them apart.
 *  A fourth state arriving with a fourth string is the case to watch. */
const QUOTED: ReadonlyArray<readonly [string, string]> = [
  ["Start Q&A", ZOOM_HOST_PANEL],
  ["Sign up to keep your rooms", ZOOM_POLICY],
  ["New link", ZOOM_LINK_OUT],
  ["Get admin link", ZOOM_HOST_PANEL],
  ["Admin link", ZOOM_HOST_PANEL],
  ["Open host controls", HOST_HANDOFF_PAGE],
  ["Stop presenting", EMBED_SESSION],
  ["Approve", ZOOM_HOST_PANEL],
  ["Hide", ZOOM_HOST_PANEL],
  ["Close room", ZOOM_HOST_PANEL],
  ["Keep it open", ZOOM_HOST_PANEL],
  ["Start a new Q&A", ZOOM_HOST_PANEL],
  ["Room code or link", EMBED_SESSION],
  ["Open room", EMBED_SESSION],
  ["Present the wall", EMBED_SESSION],
  ["Share wall and invite everyone", EMBED_SESSION],
  ["Change room", EMBED_SESSION],
  ["Back to start", EMBED_SESSION],
  ["Enter a six-character room code or an AskOne room link.", EMBED_SESSION],
  ["Sharing did not finish. Check the meeting's sharing permissions and try again.", EMBED_SESSION],
  [OUTSIDE_ZOOM, ZOOM_POLICY],
  ["Update Zoom to use AskOne in this meeting.", EMBED_BRIDGE],
  ["Turn cookies on to join this room.", ROOM_PAGE],
  ["This room isn't open.", ACTIONS],
  ["This room hasn't opened yet", ACTIONS],
];

describe("the Zoom guide quotes controls the product still renders", () => {
  it.each(QUOTED)("still renders %j", (quoted, file) => {
    expect(guide).toContain(quoted);
    expect(normalise(file)).toContain(quoted);
  });

  it("names the panel heading the picker composes from two literals", () => {
    // `AskOne in {vendor === "meet" ? "Google Meet" : "Zoom"}` is never the
    // whole string in source, so the registry above cannot hold it. Pin the
    // halves rather than dropping the claim.
    expect(guide).toContain("AskOne in Zoom");
    expect(normalise(EMBED_SESSION)).toContain("AskOne in {vendor ===");
    expect(EMBED_SESSION).toContain('"Google Meet" : "Zoom"');
  });
});

describe("the Zoom guide covers what the listing promises", () => {
  it("carries adding, using and removing, in that order", () => {
    // Zoom requires "detailed instructions on adding, using and removing the
    // app". A reviewer reads the headings; so does this.
    const adding = guide.indexOf("Adding the app");
    const using = guide.indexOf("Using it during a meeting");
    const removing = guide.indexOf("Removing the app");
    const deleting = guide.indexOf("Deleting your data");
    expect(adding).toBeGreaterThanOrEqual(0);
    expect(using).toBeGreaterThan(adding);
    expect(removing).toBeGreaterThan(using);
    expect(deleting).toBeGreaterThan(removing);
  });

  it("states the one scope, and the count of Zoom features it claims", () => {
    expect(guide).toContain("zoomapp:inmeeting");
    // "Four Zoom features are used" is a sentence about `ZOOM_CAPABILITIES`,
    // so it has something to be checked against. Adding a fifth capability
    // must fail here rather than leave the guide quietly understating what the
    // app does to a reviewer who is checking exactly that.
    expect(ZOOM_CAPABILITIES).toHaveLength(4);
    expect(guide).toContain("Four Zoom features are used");
  });

  it("distinguishes kept organization rooms from temporary Zoom rooms on removal", () => {
    const removal = guide.slice(guide.indexOf("Removing the app"), guide.indexOf("Deleting your data"));
    expect(removal).toMatch(/Rooms kept in an AskOne organization remain/);
    expect(removal).toMatch(/Temporary rooms.*automatic closure and deletion/);
  });

  it("tells the three room states apart, and names the control that exists", () => {
    // `NO_ROOM` is an unrecognised code. A prepared room and a closed room each
    // load and say their own thing, so explaining one with another's sentence
    // sends a stuck host to the wrong control — which is what this page did
    // until round 39, having copied a claim `not-found.tsx` still makes and
    // the product stopped honouring in `005`.
    expect(guide).toContain("No room answers to that code");
    expect(guide).toContain("prepared rather than opened");
    expect(guide).toContain("it opens and says it is closed");

    // `Change room` renders only while `code && !stage`, so the sentence that
    // names it must not sit in the state after Present, where the control has
    // gone. Pin the qualifier, not just the name.
    expect(guide).toContain("before you present it");
    expect(normalise(EMBED_SESSION)).toContain("{!stage && <Link href={start}>Change room</Link>}");
  });
});

describe("the Zoom guide agrees with the privacy policy about retention", () => {
  const privacy = rendered(PrivacyPage);

  it("makes the same 30-day claim, and the same admission about the sweep", () => {
    // A promise made twice in two wordings is two promises, and they drift
    // (the /terms and /privacy pair). The guide must not
    // promise an automatic deletion the product does not perform.
    expect(privacy).toContain("30 days");
    expect(guide).toContain("30 days after the room is closed");

    expect(privacy).toMatch(/sweeps expired organization rooms is not running yet/);
    expect(guide).toMatch(/sweeps expired organization rooms is not running yet/);
    expect(privacy).toContain("delete on request");
    expect(guide).toContain("delete on request");
  });

  it("only tells the reader to ask where there is somewhere to ask", async () => {
    // An imperative is a claim, and this one has two
    // states because `NEXT_PUBLIC_LEGAL_CONTACT_EMAIL` is optional — so an
    // unconditional "Ask us and we will." pointed a reader, on the page the
    // Zoom listing opens, at nothing.
    //
    // This asserted the *ambient* value was falsy, commented "the harness
    // matches production". That is the harness-default trap in the testing policy: a
    // suite that reads a developer's `.env` asserts something different on
    // every machine. The hour the owner configured the address locally
    // (`2026-09-22`) it went red naming a production fact that had not
    // changed — and it would have stayed green on every machine that happened
    // not to have it, which is the same gap facing the other way.
    //
    // So render both branches and pin each by what it produces. Neither
    // depends on what this machine has set, and the pair cannot drift apart
    // the way two separately-pinned halves can. This also retires the old
    // source-literal pin: rendering the configured branch proves the behaviour
    // the literal could only describe.
    const render = async (email: string) => {
      vi.resetModules();
      vi.stubEnv("NEXT_PUBLIC_LEGAL_CONTACT_EMAIL", email);
      const mod = await import("@/app/docs/zoom/page");
      return rendered(mod.default);
    };
    try {
      const unconfigured = await render("");
      expect(unconfigured).toContain("Write to the postal address under Support");
      expect(unconfigured).not.toContain("Ask us at");

      const configured = await render("legal@example.test");
      expect(configured).toContain("Ask us at legal@example.test and we will.");
      expect(configured).not.toContain("Write to the postal address under Support and we will.");
    } finally {
      vi.unstubAllEnvs();
      vi.resetModules();
    }
  });
});

describe("the Zoom guide is an orphan page", () => {
  it("declares its own canonical and no openGraph key", () => {
    expect(metadata.title).toBe("AskOne for Zoom");
    expect(metadata.alternates?.canonical).toBe("/docs/zoom");
    expect(typeof metadata.description).toBe("string");
    // A page declaring `openGraph` merely to set a title discards the resolved
    // file-based image, because metadata merges shallowly onto the resolved
    // object. No page here declares the key; this one is
    // new, so pin it where it would regress.
    expect(metadata.openGraph).toBeUndefined();
  });

  it("stays out of the sitemap, beside the documentation that is in it", () => {
    // An absence is assertable only when the surface is proved present, so
    // read routes the sitemap does carry before claiming this one is missing.
    // Evaluated rather than grepped: since the documentation section, the
    // sitemap's docs paths come from `src/lib/docs.ts`, so its source would
    // never contain this path whatever the registry said.
    const paths = sitemap().map(entry => new URL(entry.url).pathname);
    expect(paths).toContain("/terms");
    expect(paths).toContain("/docs");
    expect(paths).not.toContain("/docs/zoom");
  });

  it("is still crawlable, which is the half the Zoom listing depends on", () => {
    // Orphan means unlinked, not unreachable: the Marketplace listing points a
    // reviewer's crawler straight at this URL, so a `/docs` entry added to the
    // disallow list would quietly break the submission and nothing else would
    // notice. Evaluate the real rules rather than grepping the source.
    const { rules } = robots();
    const rule = Array.isArray(rules) ? rules[0] : rules;
    expect(rule.allow).toBe("/");
    const disallowed = [rule.disallow ?? []].flat();
    expect(disallowed.length).toBeGreaterThan(0); // prove the list is real before asserting absence
    expect(disallowed.some(path => "/docs/zoom".startsWith(path))).toBe(false);
  });
});

describe("the guide's numbered steps are a list the kit actually styles", () => {
  const KIT = source("design/kit.css");
  const PAGE = source("src/app/docs/zoom/page.tsx");

  /** The declarations of one `.prose <tag>` rule, as a map. */
  const declarations = (tag: string) => {
    const rule = KIT.match(new RegExp(`\.prose ${tag} \{([^}]*)\}`));
    expect(rule, `design/kit.css has no rule for .prose ${tag}`).not.toBeNull();
    return Object.fromEntries(
      rule![1]
        .split(";")
        .map(part => part.trim())
        .filter(Boolean)
        .map(part => [part.slice(0, part.indexOf(":")).trim(), part.slice(part.indexOf(":") + 1).trim()]),
    ) as Record<string, string>;
  };

  it("writes its sequences as ordered lists, which is the rule's call site", () => {
    // A rule with no call site is a comment with a test attached.
    // This page is the only `<ol>` anywhere in `src/`, so
    // the kit rule below exists for it and nothing else would report its loss.
    expect((PAGE.match(/<ol>/g) ?? []).length).toBeGreaterThanOrEqual(3);
  });

  it("gives an ordered list a marker and the same column as a bulleted one", () => {
    // Until this release `design/kit.css` had no `.prose ol` at all, because no
    // page had ever used one — so the global list reset won and four numbered
    // sequences rendered with no number, no indent and no gap, in exactly the
    // sections a Zoom reviewer is told to read as steps. Nothing could go red:
    // every assertion read the text, and the text was right.
    const ul = declarations("ul");
    const ol = declarations("ol");
    expect(ul["list-style"]).toBe("disc");
    expect(ol["list-style"]).toBe("decimal");
    // Compared against each other rather than against literals: a change to the
    // bulleted column has to move the numbered one or fail here.
    expect(Object.keys(ul).length).toBeGreaterThan(1); // the parse found real declarations
    for (const property of ["display", "flex-direction", "gap", "padding-left"]) {
      expect(ol[property], property).toBe(ul[property]);
    }
  });
});
