import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { insert, remove, rpc } from "./support/seeded";
import { HOME_TITLE } from "../../src/lib/metadata";

/* What a link preview reads when this product's URLs are pasted into Slack,
 * WhatsApp, iMessage or LinkedIn.
 *
 * Every assertion here reads the **raw response body**, never the DOM. That is
 * the whole point: a crawler makes one request, reads the bytes, and leaves. It
 * runs no JavaScript, so a tag that only exists after hydration does not exist
 * at all as far as a preview is concerned, and a DOM assertion cannot tell the
 * difference — `page.locator("meta")` would pass either way. These pages set
 * their tags through Next's `metadata` export on server components, which puts
 * them in the first response; this is the test that proves it stayed true. */

const tags = (html: string) => html.match(/<meta[^>]*>/g) ?? [];

/* Attribute values arrive escaped — `Q&A` is `Q&amp;A` in the bytes — so a
 * comparison against the string a person wrote fails on punctuation while the
 * card is perfectly correct. Decode what a crawler's parser would decode. */
const decode = (value: string) => value
  .replace(/&quot;/g, '"').replace(/&#x27;|&apos;/g, "'")
  .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");

const content = (html: string, key: string) => {
  const tag = tags(html).find((t) => t.includes(`property="${key}"`) || t.includes(`name="${key}"`));
  const raw = tag?.match(/content="([^"]*)"/)?.[1];
  return raw === undefined ? undefined : decode(raw);
};

/* Each page's own `title`, because no page declares an `openGraph` block and
   Next therefore builds `og:title` from the title the page already states. The
   landing page's is absolute — "Home — AskOne" would spend the one line a
   search result gives us on the word "Home". */
const PUBLIC = [
  ["/", HOME_TITLE],
  ["/pricing", "Pricing — AskOne"],
  ["/terms", "Terms of Use — AskOne"],
  ["/privacy", "Privacy Policy — AskOne"],
] as const;

test("every public page carries its own card in the first server response", async ({ page }) => {
  // Collected and asserted as a whole rather than page by page. A loop that
  // throws on the first page stops before it can say whether the others share
  // the fault, and "which pages" is the question that separates a broken page
  // from a broken mechanism — the distinction this whole file exists to make.
  const cards: Record<string, unknown> = {};
  const expected: Record<string, unknown> = {};

  for (const [path, title] of PUBLIC) {
    const response = await page.request.get(path);
    expect(response.status(), path).toBe(200);
    const html = await response.text();
    const image = content(html, "og:image");

    cards[path] = {
      title: content(html, "og:title"),
      site: content(html, "og:site_name"),
      card: content(html, "twitter:card"),
      // A description that is merely present is not a description; a page that
      // inherits the site's pitch reads plausibly alone and only looks wrong
      // beside its siblings.
      describesItself: (content(html, "og:description")?.length ?? 0) > 40,
      // Absolute, or most crawlers drop the card and render a bare link.
      absoluteImage: image !== undefined && /^https?:\/\//.test(image),
    };
    expected[path] = { title, site: "AskOne", card: "summary_large_image", describesItself: true, absoluteImage: true };

    if (image) {
      const fetched = await page.request.get(image);
      expect(fetched.status(), `${path} image resolves`).toBe(200);
      expect(fetched.headers()["content-type"], path).toContain("image/png");
    }
  }

  expect(cards).toEqual(expected);

  // Four pages, four cards. One title across all four is what Next gives you
  // by default, and it is the failure `shareCard` exists to prevent.
  const titles = Object.values(cards).map((c) => (c as { title: string }).title);
  expect(new Set(titles).size, "every page is titled for itself").toBe(titles.length);
});

/* A room link is the most-shared URL this product makes: every audience is
 * handed one. Its card is deliberately neutral (owner, `2026-09-18`) — the
 * room's own details never leave with the link, because a preview is fetched
 * and cached by whoever's server sees it and cannot be taken back. */
test("a room link previews without giving the room away", async ({ page }) => {
  const [workspace] = await insert("workspaces", {
    kind: "organization", clerk_org_id: `org_e2e_share_${randomUUID()}`,
  });
  const code = `S${randomUUID().replaceAll("-", "").slice(0, 5).toUpperCase()}`;
  const name = "Board strategy offsite";
  try {
    await rpc("prepare_room", {
      p_workspace_id: workspace.id, p_code: code, p_name: name,
      p_moderated: true, p_request_id: randomUUID(), p_prepared_limit: 20,
      p_starts_at: null, p_starts_tz: null,
    });

    const response = await page.request.get(`/r/${code}`);
    expect(response.status()).toBe(200);
    const html = await response.text();

    expect(content(html, "og:title")).toBe("Join the Q&A — AskOne");
    expect(content(html, "og:description")).toContain("No account needed");

    // Not the site card. The root image draws a sample join code, so a room
    // inheriting it would preview every real link with somebody else's code
    // above it — an instruction to the one audience about to act on it.
    expect(content(html, "og:image:alt")).toContain("join the Q&A");
    expect(content(html, "og:image:alt")).not.toContain("not for moderators");

    // The claim, asserted over every tag rather than over the handful we
    // thought of: nothing a preview can read names this room. The page body
    // says both, and should — the reader is standing in the room. The card is
    // what travels without them.
    //
    // The image URL is the one exception, and only for the code: Next serves a
    // route-scoped image from under that route, so the path repeats the code
    // that is already in the link being pasted. It tells the recipient nothing
    // they are not holding. The room's *name* has no such excuse and is
    // excluded from every tag, the image URL included.
    const imageUrl = /property="og:image"|name="twitter:image"/;
    for (const tag of tags(html)) {
      const readable = decode(tag);
      expect(readable, "a meta tag names the room").not.toContain(name);
      if (!imageUrl.test(tag)) expect(readable, "a meta tag carries the code").not.toContain(code);
    }

    // And it stays out of search: the code in the URL is the only thing
    // protecting a room. Previewing well and being indexed
    // are different things, and this page wants exactly one of them.
    expect(content(html, "robots")).toContain("noindex");
  } finally {
    await remove("workspaces", `id=eq.${workspace.id}`);
  }
});
