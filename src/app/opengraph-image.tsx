import { ImageResponse } from "next/og";
import { imageFonts } from "@/lib/image-fonts";
import { LANDING_HEADLINE, SITE_NAME } from "@/lib/metadata";

/* The card that stands in for the product wherever a link is pasted — Slack,
   LinkedIn, iMessage, a search result.
 *
 * Drawn rather than screenshotted, and drawn from the same tokens as the app:
 * a screenshot goes stale the day a screen changes, and a 1200×630 crop of a
 * dark page is mostly empty room. What a person needs to recognise here is the
 * one thing the product is known by — six lit cells carrying a join code, the
 * same shape they will read off a wall (`design/README.md`).
 *
 * `ImageResponse` supports flexbox and inline styles only: no grid, no
 * stylesheet, no `var(--token)`. The values below are `design/tokens.css`
 * literals: this generated image stays in the dark brand palette and cannot
 * consume CSS. The narrow exception lives in `design/README.md`. */

export const alt = `${SITE_NAME} — ${LANDING_HEADLINE}`;
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

const HOUSE = "#121016";
const PANEL_2 = "#221E2C";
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
              fontSize: 62,
              lineHeight: 1.08,
              color: TEXT,
              fontWeight: 700,
              letterSpacing: -1.6,
              maxWidth: 900,
            }}
          >
            {LANDING_HEADLINE}
          </div>
          <div style={{ fontSize: 27, color: MUTE, maxWidth: 780, lineHeight: 1.4 }}>
            Live Q&amp;A and surveys. No audience account.
            Human or AI review on every plan, within fair use.
          </div>
        </div>

        <div style={{ display: "flex", alignItems: "flex-end", justifyContent: "space-between" }}>
          <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
            <div style={{ fontSize: 17, color: MUTE, fontWeight: 500 }}>
              Join code
            </div>
            <div style={{ display: "flex", gap: 10 }}>
              {["7", "K", "Q", "2", "M", "X"].map((c) => (
                <div
                  key={c}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    width: 66,
                    height: 84,
                    borderRadius: 10,
                    background: PANEL_2,
                    border: `1px solid rgba(255,179,56,.35)`,
                    color: AMBER,
                    fontFamily: "Bricolage Grotesque",
                    fontSize: 44,
                    fontWeight: 600,
                  }}
                >
                  {c}
                </div>
              ))}
            </div>
          </div>
          <div style={{ fontSize: 21, color: FAINT }}>Start with the Free plan</div>
        </div>
      </div>
    ),
    { ...size, fonts: await imageFonts() },
  );
}
