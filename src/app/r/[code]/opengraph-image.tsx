import { ImageResponse } from "next/og";
import { imageFonts } from "@/lib/image-fonts";

/* The card a room link unfurls into, in Slack, WhatsApp, iMessage — which is
 * the most-shared URL this product makes, because every audience gets one.
 *
 * It exists to *override* the site card, not to decorate this route. The root
 * `opengraph-image` draws a sample join code (`7KQ2MX`, chosen to look like one
 * without being one), and inheriting it here would have previewed every real
 * room with somebody else's code above the link — an instruction to the one
 * audience that is about to act on it. A sample is only safe on a page that is
 * plainly about the product.
 *
 * Neutral by decision (owner, `2026-09-18`): no code, no room name, no host, no
 * counts. Two reasons that outlive the decision. A preview is fetched and
 * cached by whoever's server sees the link, so anything drawn here leaves the
 * room with it and nothing can be taken back. And a room's contents change
 * while its card does not, so any detail worth drawing is a detail that goes
 * stale on a wall somewhere. The code is already in the URL underneath.
 *
 * `ImageResponse` supports flexbox and inline styles only: no grid, no
 * stylesheet, no `var(--token)`. The literals below are `design/tokens.css`
 * values, pinned there — the narrow exception is in `design/README.md`. */

export const alt = "AskOne — join the Q&A from your phone, with no account.";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

const HOUSE = "#121016";
const TEXT = "#F1EEF6";
const MUTE = "#948EA6";
const FAINT = "#635D74";
const AMBER = "#FFB338";

export default async function Image() {
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          background: HOUSE,
          padding: 72,
          fontFamily: "Figtree",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
          <div style={{ width: 12, height: 12, borderRadius: 999, background: AMBER }} />
          <div style={{ fontFamily: "Bricolage Grotesque", fontSize: 30, color: TEXT, fontWeight: 600, letterSpacing: -0.4 }}>
            AskOne
          </div>
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: 22 }}>
          <div
            style={{
              fontFamily: "Bricolage Grotesque",
              fontSize: 68,
              lineHeight: 1.08,
              color: TEXT,
              fontWeight: 700,
              letterSpacing: -1.6,
              maxWidth: 900,
            }}
          >
            Join the Q&amp;A.
          </div>
          <div style={{ fontSize: 27, color: MUTE, maxWidth: 820, lineHeight: 1.4 }}>
            Ask a question and upvote the ones you want answered. Open the link on your phone &mdash;
            there is no account to make and nothing to install.
          </div>
        </div>

        <div style={{ fontSize: 21, color: FAINT }}>The link above opens the room</div>
      </div>
    ),
    { ...size, fonts: await imageFonts() },
  );
}
