"use client";

import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Btn, Cluster, FieldError, FieldGroup, FieldLine, Panel, PanelHead, PanelNote, PanelTitle, PanelPane, Screen, Stack } from "@/components/kit";
import { acceptsOfferedCode, embedPickerHref, embedStartPath, embedUrl, parseEmbedCode, type EmbedVendor } from "@/lib/embed";
import { loadEmbedSdk } from "@/lib/embed-sdk";
import { OUTSIDE_MEET, OUTSIDE_ZOOM } from "@/lib/zoom-policy";
import type { EmbedBridge } from "@/lib/embed-bridge";
import { CopyAddress } from "./CopyAddress";
import { MeetingLegal, MeetingPage } from "./MeetingLegal";

/** Exported for tests, which set the session the way Zoom (or its absence) would. */
export const EmbedSessionContext = createContext<{ bridge: EmbedBridge | null; error: string | null }>({ bridge: null, error: null });
const Context = EmbedSessionContext;

/** True once the meeting SDK has failed to load: an ordinary browser — the
 *  second screen a host opened on purpose — or, rarely, a Zoom client that
 *  could not start it. Before loading finishes it is false, so nothing inside
 *  Zoom flickers (L3). */
export function useOutsideMeeting(): boolean {
  const { bridge, error } = useContext(Context);
  return !bridge && !!error;
}


/** Outside a meeting the wall is the ordinary full-size projector, with no
 *  meeting toolbar across its top — the page made for a second screen (L3).
 *  Its address, to copy, rather than a link (owner, `2026-10-06`): this branch
 *  also runs inside Zoom when an old client cannot start the SDK, and a link
 *  opens nothing there. */
function ProjectorAddress({ origin, code }: { origin: string; code: string }) {
  return <CopyAddress url={`${origin}/r/${encodeURIComponent(code)}/projector`} label="Projector link" />;
}

/** Zoom: the same approved sharing flow as the ordinary toolbar — the wall
 * document mounts before sharing, so private host controls never reach the
 * call. Meet: the wall opens as the activity's main stage while this side
 * panel, with the host controls, stays where it is. */
export function EmbedPresentButton({ code, vendor = "zoom", origin }: { code: string; vendor?: EmbedVendor; origin: string }) {
  const { bridge } = useContext(Context);
  const outside = useOutsideMeeting();
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [shared, setShared] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (outside) return <Stack><PanelNote>{vendor === "meet" ? OUTSIDE_MEET : OUTSIDE_ZOOM}</PanelNote><ProjectorAddress origin={origin} code={code} /></Stack>;
  if (vendor === "zoom") return <Btn variant="primary" disabled={!bridge} onClick={() => router.push(embedUrl(window.location.origin, "zoom", code, true))}>
    Present the wall
  </Btn>;
  async function start() {
    if (!bridge || busy) return;
    setBusy(true); setError(null);
    try { await bridge.start(code); setShared(true); }
    catch { setError("Sharing did not finish. Check the meeting's sharing permissions and try again."); }
    finally { setBusy(false); }
  }
  return <Stack>
    <Btn variant="primary" disabled={!bridge || busy || shared} onClick={() => void start()}>
      {shared ? "Shared with the call" : busy ? "Sharing…" : "Present the wall to everyone"}
    </Btn>
    {error && <div role="status"><FieldError>{error}</FieldError></div>}
  </Stack>;
}

export function EmbedPickerForm({ vendor }: { vendor: EmbedVendor }) {
  const router = useRouter();
  const params = useSearchParams();
  const [input, setInput] = useState("");
  const [error, setError] = useState<string | null>(null);
  function choose() {
    const chosen = parseEmbedCode(input, window.location.origin);
    if (!chosen) { setError("Enter a six-character room code or an AskOne room link."); return; }
    const query = new URLSearchParams(params.toString());
    query.set("code", chosen);
    router.replace(`/embed/${vendor}?${query}`);
  }
  return <form onSubmit={event => { event.preventDefault(); choose(); }}><Stack>
    <FieldGroup label="Room code or link">
      <FieldLine value={input} onChange={event => setInput(event.target.value)} maxLength={512} />
    </FieldGroup>
    <Btn variant="primary" type="submit">Open room</Btn>
    {error && <div role="status"><FieldError>{error}</FieldError></div>}
  </Stack></form>;
}

export function EmbedSession({ vendor, project, children }: { vendor: EmbedVendor; project?: string; children: ReactNode }) {
  const [bridge, setBridge] = useState<EmbedBridge | null>(null);
  const [error, setError] = useState<string | null>(null);
  const router = useRouter();
  const pathname = usePathname();
  const initialStage = useRef(pathname.endsWith("/stage"));
  useEffect(() => {
    let active = true;
    let stop: (() => void) | undefined;
    const receive = (code: string) => {
      if (!active || initialStage.current) return;
      const url = new URL(window.location.href);
      // A received code is an invitation, never permission: it moves nobody
      // who already has a room, and nobody who asked to choose one.
      if (!acceptsOfferedCode(url.search)) return;
      url.searchParams.set("code", code);
      // Marks an attendee the call carried here, whose panel then shows no
      // host controls (L2). Someone who opens a room by code keeps Present.
      url.searchParams.set("via", "invite");
      router.replace(`${url.pathname}${url.search}`);
    };
    void loadEmbedSdk(vendor, project, initialStage.current).then(value => {
      if (!active) return;
      setBridge(value);
      if (value.initialCode) receive(value.initialCode);
      // A Meet attendee's panel arrives with the room in its URL; mark it the
      // way an invited Zoom attendee is marked, so it shows no host controls.
      if (value.joinedActivity && !initialStage.current) {
        const url = new URL(window.location.href);
        if (url.searchParams.has("code") && url.searchParams.get("via") !== "invite") {
          url.searchParams.set("via", "invite");
          router.replace(`${url.pathname}${url.search}`);
        }
      }
      // Meet confirmed a host opened this panel: a marker an earlier failed
      // check left in the address must not keep hiding their controls.
      if (value.hostOpened && !initialStage.current) {
        const url = new URL(window.location.href);
        if (url.searchParams.get("via") === "invite") {
          url.searchParams.delete("via");
          router.replace(`${url.pathname}${url.search}`);
        }
      }
      stop = value.listen(receive, () => setError("Could not receive the room. Enter its code to join."));
    }).catch(() => { if (active) setError(vendor === "meet" && !project
      ? "Google Meet setup is not complete. Open the room link in a browser."
      : `Open AskOne inside ${vendor === "meet" ? "Google Meet" : "Zoom"} to share it with the call.`); });
    return () => { active = false; stop?.(); };
  }, [vendor, project, router]);
  return <Context.Provider value={{ bridge, error }}>{children}</Context.Provider>;
}

export function EmbedControls({ vendor, code, stage = false, closed = false, origin }: {
  vendor: EmbedVendor; code?: string; stage?: boolean;
  /** The room under these controls is closed. */
  closed?: boolean;
  /** This request's origin, for the addresses shown as text. */
  origin: string;
}) {
  const { bridge, error: connectionError } = useContext(Context);
  const router = useRouter();
  const params = useSearchParams();
  const invited = params.get("via") === "invite";
  const start = embedStartPath(vendor, params.get("meet_sdk"));
  // A closed room in the side panel, shown without host controls. As on the
  // host panel's closed state, presenting is not offered and the one primary
  // is the way back to the start screen: a host the panel no longer
  // recognises was otherwise left facing a closed room with only a small
  // Change room link in Zoom and nothing at all in Meet (owner, `2026-10-07`).
  // "Back to start" rather than the host panel's "Start a new Q&A", because
  // here it cannot promise Start: in Zoom without a host credential the start
  // screen is the picker (`embedStartPath`).
  const ended = !!code && closed && !stage;
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [shared, setShared] = useState(false);
  async function share() {
    if (!bridge || !code || busy) return;
    if (vendor === "zoom" && !stage) {
      router.push(embedUrl(window.location.origin, vendor, code, true));
      return;
    }
    setBusy(true); setError(null);
    try { await bridge.start(code); setShared(true); }
    catch { setError("Sharing did not finish. Check the meeting's sharing permissions and try again."); }
    finally { setBusy(false); }
  }
  // Zoom shares this very document once shareApp succeeds, so the presenter's
  // controls must leave it: the call sees the wall, not the host's buttons.
  // What remains is a bar that appears only under the host's pointer (L2).
  if (stage && shared) return vendor === "zoom" && code ? <PresentingBar code={code} /> : null;
  // An attendee the call carried in: the room and the legal links, nothing a
  // host uses (owner, `2026-10-01`). Change room stays, so anyone can still
  // open a room by code and present it from their own panel — the picker,
  // `choose=1`, so the call cannot carry them straight back. Open or closed
  // alike: Back to start is the host's way out, and an attendee is not
  // offered host actions. A client-side link, so Meet's add-on session
  // survives (a full load without `meet_sdk` cannot reconnect it).
  if (code && !stage && invited) return <Screen compact><Cluster>
    <Link href={embedPickerHref(vendor, params.get("meet_sdk"))}>Change room</Link>
    <MeetingLegal origin={origin} />
  </Cluster></Screen>;
  // The picker is the whole panel, so it is a participant screen with the
  // reading measure and the brand slot. Once a room is mounted below, these
  // controls are a toolbar above the room's own participant `Screen`, which
  // already carries the brand slot: a second one here drew two brand lines
  // on one 320px panel (whole-range review round 1).
  return <Screen compact meeting participant={!stage && !code}>
    <Panel>
      {!code && <PanelHead><PanelTitle>AskOne in {vendor === "meet" ? "Google Meet" : "Zoom"}</PanelTitle></PanelHead>}
      <PanelPane><Stack>
        {!code && <EmbedPickerForm vendor={vendor} />}
        {ended && <Btn variant="primary" href={start}>Back to start</Btn>}
        {code && !ended && !(vendor === "meet" && stage) && <Cluster>
          <Btn variant="primary" disabled={!bridge || busy || shared} onClick={share}>
            {shared ? "Shared with the call" : busy ? "Sharing…" : stage ? "Share wall and invite everyone" : vendor === "meet" ? "Start activity for everyone" : "Present the wall"}
          </Btn>
          {/* Both vendors (Meet had none), and only in the panel: once the
              wall is up, Zoom's way out is Back to panel. */}
          {!stage && <Link href={start}>Change room</Link>}
          {vendor === "zoom" && stage && <BackToPanel code={code} />}
        </Cluster>}
        {error ? <div role="status"><FieldError>{error}</FieldError></div>
          : connectionError && (vendor === "zoom" && !bridge
            ? <div role="status"><PanelNote>{OUTSIDE_ZOOM}</PanelNote></div>
            : <div role="status"><FieldError>{connectionError}</FieldError></div>)}
        {code && !ended && vendor === "zoom" && !stage && !bridge && connectionError && !error && <ProjectorAddress origin={origin} code={code} />}
        {/* The console as its address, not a new-tab link: inside Zoom
            "Choose a room in the console ↗" opened nothing (owner,
            `2026-10-06`). It left the action row with the anchor, because a
            sentence is not a control. */}
        <MeetingPage origin={origin} page="console" />
        <MeetingLegal origin={origin} />
      </Stack></PanelPane>
    </Panel>
  </Screen>;
}

/** Leaving the wall for the host panel, which holds private questions. This
 *  document may still be what Zoom is sharing — including after a reload,
 *  which forgets that sharing started — so it asks Zoom to stop first and
 *  goes back only once Zoom confirms. If Zoom does not, it says so and waits
 *  for a second, deliberate press: the host can see Zoom's own sharing state
 *  and we cannot (L2 review round 1, finding 1). */
function useLeaveWall(code: string) {
  const { bridge } = useContext(Context);
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [unconfirmed, setUnconfirmed] = useState(false);
  async function leave() {
    if (busy) return;
    if (unconfirmed) { router.replace(`/embed/zoom?code=${code}`); return; }
    setBusy(true);
    const stopped = bridge ? await bridge.stop() : false;
    setBusy(false);
    if (stopped) router.replace(`/embed/zoom?code=${code}`);
    else setUnconfirmed(true);
  }
  return { leave, busy, unconfirmed };
}

const UNCONFIRMED_STOP = "Zoom may still be sharing this screen. Stop sharing in Zoom, then select Back to panel.";

function BackToPanel({ code }: { code: string }) {
  const { leave, busy, unconfirmed } = useLeaveWall(code);
  return <>
    <Btn variant="ghost" disabled={busy} onClick={() => void leave()}>{busy ? "Stopping…" : "Back to panel"}</Btn>
    {unconfirmed && <span role="status">{UNCONFIRMED_STOP}</span>}
  </>;
}

/** On a wall Zoom is sharing, the call sees whatever this panel renders, so
 *  this bar is visible only while the host's pointer is over the wall (or a
 *  key moves focus into it) and fades a few seconds after it leaves. It
 *  carries no link to the host controls: anything shown here, the call sees.
 *  Stop presenting ends the share and returns to the host panel (L2). */
function PresentingBar({ code }: { code: string }) {
  const { leave, busy, unconfirmed } = useLeaveWall(code);
  const [visible, setVisible] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => {
    const show = () => {
      setVisible(true);
      clearTimeout(timer.current);
      timer.current = setTimeout(() => setVisible(false), 2500);
    };
    window.addEventListener("pointermove", show);
    window.addEventListener("keydown", show);
    return () => { window.removeEventListener("pointermove", show); window.removeEventListener("keydown", show); clearTimeout(timer.current); };
  }, []);
  return <div className="presenting-bar" data-visible={visible || unconfirmed || undefined} role="toolbar" aria-label="Presenting">
    <Btn variant="primary" size="sm" disabled={busy} onClick={() => void leave()}>
      {busy ? "Stopping…" : unconfirmed ? "Back to panel" : "Stop presenting"}
    </Btn>
    <span role="status">{unconfirmed ? UNCONFIRMED_STOP : "Back to your panel"}</span>
  </div>;
}
