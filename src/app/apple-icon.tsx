import { ImageResponse } from "next/og";
import { imageFonts } from "@/lib/image-fonts";

/* The icon iOS uses when someone adds AskOne to a home screen. Without one,
 * Safari screenshots the page and uses that — which for this product would be
 * a thumbnail of whatever room the person happened to be in.
 *
 * The same mark as `icon.svg` and the share cards, at the same proportion: the
 * house, and one lit lamp in it. Three surfaces signing the product the same
 * way is the whole point of having a mark, so the dot keeps its 34% of the
 * width rather than being re-eyeballed at this size.
 *
 * Drawn full-bleed and square with no corner radius — iOS masks the corners
 * itself, and a rounded PNG under that mask renders a dark seam. */

export const size = { width: 180, height: 180 };
export const contentType = "image/png";

const HOUSE = "#121016";
const AMBER = "#FFB338";

export default async function AppleIcon() {
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          background: HOUSE,
        }}
      >
        <div style={{ width: 62, height: 62, borderRadius: 999, background: AMBER }} />
      </div>
    ),
    // This mark contains no text. It shares the renderer's local font contract
    // without adding lettering or changing the approved lamp geometry.
    { ...size, fonts: await imageFonts() },
  );
}
