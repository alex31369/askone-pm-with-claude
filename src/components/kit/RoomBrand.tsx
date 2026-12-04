/** The two things that used to share one slot, now separated because they are
 *  not the same object and do not belong in the same place.
 *
 *  A customer's logo is **letterhead**: it says whose room this is, so it sits
 *  above the room's name on both public surfaces (owner decision,
 *  `2026-09-20`). Our own line is an **acquisition footer**: it asks the
 *  audience to go and start their own room, which is a thing to offer on the
 *  way out, never above the name of the room they just joined.
 *
 *  They remain mutually exclusive, exactly as they were when one component
 *  chose between them: paying for branding is what removes our line, so each
 *  renders nothing in the other's case. Keeping that in the components rather
 *  than at the call sites is what stops a surface showing both. */

/** The offer, in one wording, because it is one claim on three surfaces — the
 *  phone footer, the wall, and `PlanSummary`, which sells the *absence* of it
 *  as a Premium feature. Two wordings would be two claims and they drift;
 * the surfaces differ in presentation only, and which
 *  presentation each gets is decided by whether the reader can tap it. */
export const ROOM_OFFER = "Create your own room — free";

/** The paid letterhead. Nothing at all on a room that is not branded. */
export function RoomLogo({ logoKey, wall = false }: { logoKey?: string | null; wall?: boolean }) {
  if (!logoKey) return null;
  return <span className={`room-brand room-brand--head${wall ? " room-brand--wall" : ""}`}>
    {/* Native image: immutable same-origin bytes, no optimizer or remote source.
        First-party on purpose — this renders on an anonymous phone, on a product
        that ships with essential cookies only. */}
    {/* eslint-disable-next-line @next/next/no-img-element */}
    <img src={`/logos/${logoKey}`} alt="Organization logo" />
  </span>;
}

/** The public acquisition slot. The wall has no clickable or tracked address.
 *  Nothing at all once the room is branded — the logo above is what was paid for.
 *
 *  The phone is design variant B (owner, `2026-09-21`): the same slot and the
 *  same size as the muted sentence it replaces, with **no fill**. What makes it
 *  read as an offer instead of as legal small print is three cheap things — a
 *  hairline above it, the verb in full ink, and the address wearing the accent
 *  as a *link* colour. It stays quiet deliberately: the one amber fill on this
 *  screen is the host's **Ask**, and a second one would compete with the single
 *  control the whole product exists for.
 *
 *  The arrow is the new tab, and the new tab is the point — a visitor part-way
 *  through typing a question must not lose the room to read about us. */
export function RoomBrand({ logoKey, wall = false, preview = false, demo = false, meeting = false }: { logoKey?: string | null; wall?: boolean; preview?: boolean; demo?: boolean; meeting?: boolean }) {
  if (logoKey) return null;
  if (wall) {
    return <span className="room-brand room-brand--wall">
      <span>{ROOM_OFFER} · <span className="room-brand__address">askone.org</span></span>
    </span>;
  }
  /* `demo` means the open, non-embedded demo view: the caller excludes closed
     rooms because their reset returns early, and their ordinary offer needs no
     disclosure. The demo should look like a real room above this footer.
     The landing now tells the AI story and the demo's name already names it,
     so this slot does not repeat the screening pitch. Nor does it promise a
     real room keeps its questions: the purge/retention job is still unbuilt.
     `logoKey` suppresses the whole slot, including this disclosure, once.
     `ROOM_OFFER` and demo attribution survive as the shared acquisition claim. */
  /* `meeting` is the audience view inside the Zoom or Meet panel (owner,
     `2026-10-07`, backlog 16). Zoom's webview opens no new tab, so a link there
     is a control that does nothing; the slot keeps its place and its words and
     gives the address as text, as the wall does, with no arrow promising a tab
     and no anchor to count. An ordinary browser keeps the counted link. The
     page says which it is; nothing here reads the URL. */
  if (meeting) return <span className="room-brand room-brand--cta"><span className="room-brand__offer">
    <span className="room-brand__verb">{ROOM_OFFER}</span>
    <span className="room-brand__address">askone.org</span>
  </span></span>;
  const address = <span className="room-brand__go">askone.org <span aria-hidden="true">&#8599;</span></span>;
  const offer = demo ? <>
    <strong className="room-brand__hook">Like what you see?</strong>
    <span>This demo resets every few hours.</span>
    <span className="room-brand__line"><span className="room-brand__verb">{ROOM_OFFER}</span> · {address}</span>
  </> : <>
    <span className="room-brand__verb">{ROOM_OFFER}</span>
    {address}
  </>;
  /* `preview` is the admin's logo panel showing what an unbranded room's footer
     holds. It must look identical and must not *be* the link: the whole reason
     this slot is tracked is to count audience clicks, and a host tapping their
     own preview would be one of them. So the same classes, no anchor. */
  if (preview) return <span className="room-brand room-brand--cta"><span className="room-brand__offer">{offer}</span></span>;
  return <span className="room-brand room-brand--cta">
    <a className="room-brand__offer" href={`/?utm_source=${demo ? "demo" : "room"}&utm_medium=participant&utm_campaign=loop`} target="_blank" rel="noopener noreferrer">{offer}</a>
  </span>;
}
