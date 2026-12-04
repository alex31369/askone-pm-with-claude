import { z } from "zod";

export type EmbedVendor = "meet" | "zoom";
export const embedVendor = z.enum(["meet", "zoom"]);
export const embedRoomCode = z.string().trim().regex(/^[a-z0-9]{6}$/i).transform(value => value.toUpperCase());
const state = z.object({ version: z.literal(1), code: embedRoomCode });

export function readEmbedState(value: unknown): string | null {
  try {
    const parsed = state.safeParse(typeof value === "string" ? JSON.parse(value) : value);
    return parsed.success ? parsed.data.code : null;
  } catch { return null; }
}

/** Public room links are input conveniences, never navigation destinations.
 *
 *  This is the one place a **person types or pastes** a code, and it is the
 *  only place whitespace is forgiven. `Marquee` draws a join code as six
 *  `.marquee__cell` spans, each a flex item and therefore a block box, so
 *  every browser puts whitespace between them on copy: the owner pasted
 *  `W Q Y J 7 G` off our own screen into the Meet panel and was told to enter
 *  a six-character code (`2026-09-22`). `\s` already covers the NBSP and the
 *  other Unicode spaces a paste can carry; zero-width characters are not `\s`
 *  and are deliberately left out, because nothing in this product renders one
 *  and a stripper that eats invisible characters is a stripper nobody can
 *  reason about.
 *
 *  `embedRoomCode` itself stays strict. It is also the schema for `?code=` on
 *  `/embed/[vendor]` and `/embed/[vendor]/stage`, and the output contract of
 *  `embedUrl` — machine boundaries, where a space means a bug upstream and
 *  should say so rather than be swallowed. */
export function parseEmbedCode(input: string, origin: string): string | null {
  const plain = embedRoomCode.safeParse(input.replace(/\s+/g, ""));
  if (plain.success) return plain.data;
  try {
    const url = new URL(input.trim());
    if (url.origin !== origin) return null;
    const match = /^\/r\/([a-z0-9]{6})\/?$/i.exec(url.pathname);
    return match ? embedRoomCode.parse(match[1]) : null;
  } catch { return null; }
}

/** The picker follows the call's announced room only when nobody has chosen
 *  one and nobody has asked to. `choose=1` is how a host types their own code
 *  while another instance in the same call is already presenting a room:
 *  every presenting instance answers the request the picker sends, and the
 *  first reply would otherwise carry the host into somebody else's Q&A with no
 *  way back (K1a round 1, finding 1). */
export function acceptsOfferedCode(search: string): boolean {
  const params = new URLSearchParams(search);
  return !params.has("code") && params.get("choose") !== "1";
}

export function embedUrl(origin: string, vendor: EmbedVendor, code: string, stage = false): string {
  const url = new URL(`/embed/${vendor}${stage ? "/stage" : ""}`, origin);
  url.searchParams.set("code", embedRoomCode.parse(code));
  return url.href;
}

/** The panel's start screen, from a room the panel shows without host
 *  controls: a host whose credential lapsed or belongs to another sign-in, a
 *  member who opened an organization room by code, anyone who typed one. A
 *  closed room there left the person with nothing to press but a small Zoom
 *  link and, in Meet, nothing at all (owner, `2026-10-07`).
 *
 *  Each vendor's start screen is a different address. **Zoom** keeps the host
 *  panel's own `choose=1`: a valid host credential renders Start there, and the
 *  flag refuses a room the call announces, which in Zoom any presenting panel
 *  answers. Without a credential Zoom's start screen is the picker, and no
 *  address can do better: Zoom sends its signed context on the app's first
 *  load from the client, not on a navigation (`refreshZoomHostCookie`).
 *  **Meet** drops `choose=1`, because there it also
 *  suppresses the Google sign-in panel, which is the start screen for a Meet
 *  user without a host cookie; a signed-in Meet host gets Start either way. A
 *  Meet panel announces no room after it loads (its listener is a no-op), so
 *  nothing is offered to refuse. Meet's `meet_sdk` is carried, as `embedBase`
 *  carries it: the add-on SDK reads it from the address on every load.
 *
 *  Use it as a client-side link, so the meeting SDK session survives. */
export function embedStartPath(vendor: EmbedVendor, meetSdk: string | null | undefined): string {
  if (vendor === "zoom") return "/embed/zoom?choose=1";
  return meetSdk ? `/embed/meet?${new URLSearchParams({ meet_sdk: meetSdk })}` : "/embed/meet";
}

/** The room picker (`choose=1`), keeping Meet's `meet_sdk` for the same reason
 *  as `embedStartPath`. For people who should pick a room rather than start
 *  one, e.g. an attendee the call carried in (L13 review 1). */
export function embedPickerHref(vendor: EmbedVendor, meetSdk: string | null | undefined): string {
  const query = new URLSearchParams({ choose: "1" });
  if (vendor === "meet" && meetSdk) query.set("meet_sdk", meetSdk);
  return `/embed/${vendor}?${query}`;
}

export function embedBase(vendor: EmbedVendor, code: string, params: Record<string, string | string[] | undefined>) {
  const query = new URLSearchParams({ code });
  // Meet adds this bridge parameter when opening a frame. Keep it through
  // question navigation/reload, without reflecting arbitrary query fields.
  if (typeof params.meet_sdk === "string") query.set("meet_sdk", params.meet_sdk);
  // An attendee carried in by the call's invitation keeps the trimmed toolbar
  // through question navigation (L2). It grants nothing; it only hides controls.
  if (params.via === "invite") query.set("via", "invite");
  return `/embed/${vendor}?${query}`;
}

/** Where to send a panel whose `?code=` is not a room code at all.
 *
 *  Zoom appends its OAuth authorization code to the **Home URL**, which is
 *  `/embed/zoom`, so a freshly installed app arrives carrying `?code=` with
 *  thirty-odd characters in it. No dashboard field prevents that: the OAuth
 *  Redirect URL is `/embed/zoom/install` and is correct, and that route
 *  already drops the query — this is a second, separate thing Zoom does, and
 *  it lands on the picker (owner, `2026-09-22`, installing the app twice).
 *
 *  Reading it as a room code made the whole install end on *"This room isn't
 *  open."*, which is the install route's stated invariant — never interpret an
 *  OAuth code as a public room code — being kept in one file and broken in the
 *  file next to it. Three things have to happen rather than one, which is why
 *  this is a redirect and not a fallthrough to the picker: the dead end goes,
 *  the credential leaves the address bar and so the browser's history and any
 *  referrer, and `acceptsOfferedCode` starts returning true again, without
 *  which a participant who arrived this way could never be carried into the
 *  room somebody is presenting.
 *
 *  A well-formed code for a room that does not exist is **not** this case and
 *  must keep its 404: ids are unguessable, and not-found and not-owned answer
 *  the same way.
 *
 *  Always carry a query: Netlify completes a bare redirect target with the
 *  incoming query, reattaching the credential and looping (K9, 2026-09-22).
 *  `picker=1` is a fixed marker with no selection behaviour. Defaulting to
 *  `choose=1` would stop a fresh install accepting the call's announced room;
 *  preserve that flag only when the person already asked to choose.
 *
 *  Allowlisted, like `embedBase` above and for the same reason — whatever else
 *  a vendor hangs on this URL is not ours to carry forward. */
export function embedPickerPath(vendor: EmbedVendor, params: Record<string, string | string[] | undefined>) {
  const query = new URLSearchParams({ picker: "1" });
  if (params.choose === "1") query.set("choose", "1");
  if (typeof params.meet_sdk === "string") query.set("meet_sdk", params.meet_sdk);
  return `/embed/${vendor}?${query}`;
}
