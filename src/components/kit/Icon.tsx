import type { CSSProperties } from "react";
import type { LucideIcon } from "lucide-react";

/** `design/README.md` — lucide, always; sized through `--icon`, never restyled.
 *  The stroke is the kit's `--icon-stroke`, set on `.icon` in `kit.css`: CSS
 *  outranks the attribute lucide writes, so one token draws every glyph. */
export function Icon({ glyph: Glyph, size = 16 }: { glyph: LucideIcon; size?: number }) {
  return (
    <Glyph
      className="icon"
      style={{ "--icon": `${size}px` } as CSSProperties}
      aria-hidden="true"
    />
  );
}
