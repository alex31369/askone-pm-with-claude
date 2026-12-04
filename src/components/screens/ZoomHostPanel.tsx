"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Hourglass, Square } from "lucide-react";
import { Btn, By, Cluster, FieldError, Icon, Label, Marquee, MarqueeFoot, Overlay, Panel, PanelCount,
  PanelHead, PanelNote, PanelPane, PanelTitle, QRow, Screen, Stack } from "@/components/kit";
import { closeZoom, issueZoomHostLink, issueZoomKeep, moderateZoom, startZoom, zoomCloseSurvey, zoomCreateSurvey, zoomDeleteSurvey,
  zoomHideSurveyText, zoomLaunchSurvey, zoomSetSurveyResultsPublic, zoomUpdateSurvey } from "@/app/embed/zoom/actions";
import { embedStartPath } from "@/lib/embed";
import type { Survey } from "@/lib/surveys";
import { SurveyActionsProvider, type SurveyActions } from "./SurveyActions";
import { SurveysPanel } from "./SurveysPanel";

const ZOOM_SURVEY_ACTIONS: SurveyActions = {
  createSurvey: zoomCreateSurvey, updateSurvey: zoomUpdateSurvey, setSurveyResultsPublic: zoomSetSurveyResultsPublic,
  hideSurveyText: zoomHideSurveyText, launchSurvey: zoomLaunchSurvey, closeSurvey: zoomCloseSurvey, deleteSurvey: zoomDeleteSurvey,
};
import { ZoomLinkOut } from "./ZoomLinkOut";
import { CopyAddress } from "./CopyAddress";
import { attempt } from "@/lib/action-call";
import type { ZoomHostPanel as PanelData, ZoomRoomSummary, ZoomStartInput, ZoomStartResult } from "@/lib/zoom-host";
import { AutoRefresh } from "./AutoRefresh";
import { EmbedPickerForm, EmbedPresentButton } from "./EmbedSession";
import { MeetingLegal, MeetingPage } from "./MeetingLegal";
import { ThemeSwitch } from "@/components/ThemeSwitch";
import { ZOOM_CLOSED_RETENTION_SECONDS, ZOOM_HANDOFF_MAX_AGE, ZOOM_KEEP_ACTION, ZOOM_LIFETIME_SENTENCE } from "@/lib/zoom-policy";
import type { EmbedVendor } from "@/lib/embed";
import { ANONYMOUS_HOST_IDENTITY_NOTE, HOST_ADMIN_LINK_WARNING } from "@/lib/anonymous-host-copy";

const MEETING = { zoom: "Zoom", meet: "Google Meet" } as const;
/** What the start screen says is kept, per meeting platform. */
const IDENTITY_NOTE = ANONYMOUS_HOST_IDENTITY_NOTE;

/** `signUp` only where this Zoom user has no rooms yet. Where they have any,
 * signing up goes through ZoomKeepEntry, so it carries the rooms with it.
 * The sign-up page, Privacy and Terms are addresses to read, not links
 * (`MeetingLegal`): Zoom's webview opens no new tab. The sign-up line sits
 * above the footer row rather than in it, being a sentence and not a label. */
function ZoomLinks({ origin, signUp = false }: { origin: string; signUp?: boolean }) {
  return <>
    {signUp && <MeetingPage origin={origin} page="signUp" />}
    <Cluster>
      <ThemeSwitch />
      <MeetingLegal origin={origin} />
    </Cluster>
  </>;
}

function StartControl({ openRoom, vendor }: { openRoom: ZoomRoomSummary | null; vendor: EmbedVendor }) {
  const router = useRouter();
  const intent = useRef<ZoomStartInput | null>(null);
  const [warning, setWarning] = useState<Extract<ZoomStartResult, { kind: "confirmation" }> | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function start(confirmRoomId?: string) {
    if (busy) return;
    if (!intent.current) {
      const time = new Date();
      intent.current = { requestId: crypto.randomUUID(), localTime: `${String(time.getHours()).padStart(2, "0")}:${String(time.getMinutes()).padStart(2, "0")}` };
    }
    setBusy(true); setError(null);
    const result = await attempt(() => startZoom({ ...intent.current!, confirmRoomId }));
    setBusy(false);
    if ("error" in result) { setError(result.error); return; }
    if (result.kind === "confirmation") { setWarning(result); return; }
    if (result.kind === "limited") {
      setError(result.limit === "user" ? "You have started ten rooms today. Start another after midnight UTC."
        : result.limit === "ip" ? "This connection has reached its daily room limit. Try again after midnight UTC."
        : "Anonymous starts have reached today's limit. Use a room from the AskOne console, or start tomorrow.");
      return;
    }
    intent.current = null; setWarning(null);
    router.replace(`/embed/${vendor}?code=${result.room.code}`);
  }
  function cancel() { if (!busy) { setWarning(null); intent.current = null; setError(null); } }
  return <Stack>
    {openRoom && <Btn variant="primary" href={`/embed/${vendor}?code=${openRoom.code}`}>Return to {openRoom.name}</Btn>}
    {/* Keep the trigger focused while preflight runs, so Cancel can return to
        it when the native confirmation dialog closes. start() guards repeats. */}
    <Btn variant={openRoom ? "ghost" : "primary"} aria-disabled={busy || undefined} onClick={() => void start()}>
      {busy ? "Starting…" : "Start Q&A"}
    </Btn>
    <PanelNote>{IDENTITY_NOTE[vendor]}{" "}
      {ZOOM_LIFETIME_SENTENCE} By starting, you accept the{" "}
      <a href="/terms" target="_blank" rel="noopener noreferrer">Terms</a> and{" "}
      <a href="/privacy" target="_blank" rel="noopener noreferrer">Privacy Policy</a>.
    </PanelNote>
    {error && !warning && <div role="status"><FieldError>{error}</FieldError></div>}
    <Overlay presentation="dialog" label="Start a new Q&A" open={!!warning} undismissable={busy} onClose={cancel}
      title={<PanelTitle>Start a new Q&A?</PanelTitle>} closeDisabled={busy}>
      {warning && <Stack>
        <PanelNote>This closes “{warning.room.name}”. It has {warning.room.questionCount} {warning.room.questionCount === 1 ? "question" : "questions"}.
          The questions stay readable, and nobody can ask or vote there after it closes.</PanelNote>
        {error && <div role="status"><FieldError>{error}</FieldError></div>}
        <Btn variant="primary" data-overlay-autofocus disabled={busy} onClick={() => router.replace(`/embed/${vendor}?code=${warning.room.code}`)}>
          Keep presenting {warning.room.name}
        </Btn>
        <Btn variant="ghost" disabled={busy} onClick={() => void start(warning.room.id)}>Close it and start a new Q&A</Btn>
        <Btn variant="ghost" disabled={busy} onClick={cancel}>Cancel</Btn>
      </Stack>}
    </Overlay>
  </Stack>;
}

/** One action, two jobs: keep is the only way to sign up from the panel, so
 * the link it gives carries the rooms with it (owner, `2026-10-01`). Zoom
 * cannot open it, so it is shown to copy, with a QR code (L2). A secondary
 * action everywhere: on a closed room the primary is Start a new Q&A
 * (owner, `2026-10-06`). */
function ZoomKeepEntry({ code, disabled = false, onBusyChange }: {
  code?: string; disabled?: boolean; onBusyChange?: (busy: boolean) => void;
}) {
  return <Stack>
    <ZoomLinkOut action={ZOOM_KEEP_ACTION} label="Keep link" disabled={disabled} onBusyChange={onBusyChange}
      issue={() => issueZoomKeep(code)}
      note="Open this link in your browser to create an account or sign in. It works once, within an hour." />
    <PanelNote>Already have an account? Sign in on the next page.</PanelNote>
  </Stack>;
}

/** The host panel on a second screen or a phone, so surveys and the waiting
 * list stay in reach while the wall is shared — Zoom shares this panel
 * itself, so they cannot be opened here once presenting (L2). Never rendered
 * on the wall: anyone who could see the link could run the room.
 *
 * Called the **admin link** since `2026-10-06`: the owner read "Run it from
 * another screen" as neither handing over admin controls nor something to keep
 * to yourself. Not "Share admin link", his first suggestion: the one thing
 * the card must say is not to share it, and a verb inviting the opposite would
 * sit right above that sentence. No QR, at his word. */
function ZoomHostLinkEntry({ disabled = false, onBusyChange }: { disabled?: boolean; onBusyChange?: (busy: boolean) => void }) {
  return <ZoomLinkOut action="Get admin link" label="Admin link" disabled={disabled} onBusyChange={onBusyChange}
    issue={() => issueZoomHostLink()}
    note={`Paste it into a browser on your other screen or phone. It works once, within ${ZOOM_HANDOFF_MAX_AGE / 60} minutes, and a new link cancels this one.`} />;
}

export function ZoomStartPanel({ openRoom, roomCount, vendor = "zoom", origin }: {
  openRoom: ZoomRoomSummary | null; roomCount: number; vendor?: EmbedVendor;
  /** This request's origin, for the addresses the panel shows as text. */
  origin: string;
}) {
  return <Screen compact measure><Panel>
    <PanelHead><PanelTitle>AskOne in {MEETING[vendor]}</PanelTitle></PanelHead>
    <PanelPane><Stack>
      <PanelNote>Collect and rank your audience's questions. AI reviews questions before they appear. <strong>No account needed.</strong></PanelNote>
      <StartControl openRoom={openRoom} vendor={vendor} />
    </Stack></PanelPane>
    {roomCount > 0 && <PanelPane divided><Stack>
      <PanelTitle>Keep your rooms</PanelTitle>
      <PanelNote>You have {roomCount} {roomCount === 1 ? "room" : "rooms"} available to keep, including rooms you already closed.</PanelNote>
      <PanelNote>Create an account or sign in, choose your organization, and confirm. You can do this from any meeting while the rooms still exist.</PanelNote>
      <ZoomKeepEntry />
    </Stack></PanelPane>}
    <PanelPane divided><Stack><PanelNote>Or join one</PanelNote><EmbedPickerForm vendor={vendor} /><ZoomLinks origin={origin} signUp={roomCount === 0} /></Stack></PanelPane>
  </Panel></Screen>;
}

export function ZoomHostPanel({ panel, surveys = [], vendor = "zoom", origin }: {
  panel: PanelData; surveys?: Survey[]; vendor?: EmbedVendor;
  /** This request's origin: the join link, the projector and the legal
   *  addresses are printed from it, as the console and the wall print theirs. */
  origin: string;
}) {
  // The host's way back to start. Meet keeps `meet_sdk` so a later full load
  // of this address still reconnects the add-on (L13 review 1); Zoom gets
  // `choose=1`, its start screen for a host.
  const searchParams = useSearchParams();
  const start = embedStartPath(vendor, searchParams.get("meet_sdk"));
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [closeError, setCloseError] = useState<string | null>(null);
  const [closing, setClosing] = useState(false);
  const room = panel.room;
  const open = room.status === "open";
  async function decide(id: string, approve: boolean) {
    if (busy) return;
    setBusy(true); setError(null);
    const result = await attempt(() => moderateZoom(room.code, id, approve));
    if ("error" in result) setError(result.error);
    else router.refresh();
    setBusy(false);
  }
  async function close() {
    if (busy) return;
    setBusy(true); setCloseError(null);
    const result = await attempt(() => closeZoom(room.code));
    if ("error" in result) setCloseError(result.error);
    else { setClosing(false); router.refresh(); }
    setBusy(false);
  }
  return <Screen compact measure>
    <AutoRefresh paused={busy || closing} />
    <Panel>
      <PanelHead><PanelTitle>{room.name}</PanelTitle><PanelCount>{open ? "Live" : "Closed"}</PanelCount></PanelHead>
      <PanelPane><Stack>
        <Marquee code={room.code} label={<Label>Room code</Label>}>
          {/* The join link as itself, never an anchor: Zoom's webview opens
              nothing, so "Open audience link ↗" was dead there (owner,
              `2026-10-06`). */}
          <CopyAddress url={`${origin}/r/${room.code}`} label="Join link" />
          <MarqueeFoot>{room.questionCount} {room.questionCount === 1 ? "question" : "questions"}</MarqueeFoot>
        </Marquee>
        {open ? <EmbedPresentButton code={room.code} vendor={vendor} origin={origin} /> : <>
          <PanelNote>This room is closed. Keep it before its questions are deleted.</PanelNote>
          {/* The way back to the start screen, so someone trying AskOne inside a
              meeting is never left with only Keep (owner, `2026-10-06`). It is
              the route Change room always took: with a host credential,
              `?choose=1` renders the start screen (Start Q&A with its consent
              line, Keep, and the code picker) and refuses a code the call
              offers, so it cannot carry the host into someone else's room.
              Change room is folded into it here, having the same destination. */}
          <Btn variant="primary" href={start}>Start a new Q&A</Btn>
        </>}
      </Stack></PanelPane>
      {/* The room's own controls, together (owner, `2026-10-06`): Close room
          sat at the foot of the keep panel as a quiet button, nearly invisible
          to a host coming back to the panel. It is the destructive tier now,
          beside Change room and pushed to the far end of the row from it, in
          its own pane, so the panel's hairline divider sets the actions that
          leave this room apart from the ones that run it ("add separator
          before Close room"). */}
      {open && <PanelPane divided><Stack>
        <Cluster>
          {/* Client-side, like Start a new Q&A: a full load of a Meet panel
              without its `meet_sdk` parameter cannot reconnect the add-on. */}
          <Link href={start}>Change room</Link>
          <Cluster push>
            <Btn variant="danger" tap aria-haspopup="dialog" disabled={busy} onClick={() => { setCloseError(null); setClosing(true); }}>
              <Icon glyph={Square} size={15} /> Close room
            </Btn>
          </Cluster>
        </Cluster>
        {closeError && !closing && <div role="status"><FieldError>{closeError}</FieldError></div>}
      </Stack></PanelPane>}
    </Panel>
    <Panel>
      <PanelHead><PanelTitle>Waiting for you</PanelTitle><PanelCount>{panel.waitingCount}</PanelCount></PanelHead>
      {!panel.waitingCount ? <PanelPane><PanelNote>No questions are waiting. AI reviews new questions automatically.</PanelNote></PanelPane>
        : <>{panel.waiting.map(q => <QRow key={q.id} variant="pending" gutter={<Icon glyph={Hourglass} size={13} />} text={q.text}
          meta={<By>{q.byName ?? "A participant"}</By>} vote={null} actions={<>
            {/* The waiting row's one primary while the room is open (call 4); a
                closed room's one primary is Start a new Q&A. */}
            <Btn variant={open ? "primary" : "ghost"} size="sm" disabled={busy} onClick={() => void decide(q.id, true)} aria-label={`Approve: ${q.text}`}>Approve</Btn>
            <Btn variant="ghost" size="sm" disabled={busy} onClick={() => void decide(q.id, false)} aria-label={`Hide: ${q.text}`}>Hide</Btn>
          </>} />)}<PanelPane><PanelNote>These questions need a person to review them. {panel.waitingCount > panel.waiting.length &&
            `Showing the first ${panel.waiting.length}; more appear as you review them.`}</PanelNote></PanelPane></>}
      {/* A refused Approve/Hide is reported where the decision was made, not
          at the foot of the keep panel where it shared Close room's line. */}
      {error && <PanelPane><div role="status"><FieldError>{error}</FieldError></div></PanelPane>}
    </Panel>
    {/* The members' survey panel, writing through the Zoom host's own actions
        (L2). Live surveys reach every phone and the shared wall. */}
    <SurveyActionsProvider value={ZOOM_SURVEY_ACTIONS}>
      <SurveysPanel code={room.code} roomStatus={room.status} surveys={surveys}
        closedNote="This room is closed and can’t be reopened. Start a new Q&A to run more surveys." />
    </SurveyActionsProvider>
    <Panel><PanelPane><Stack>
      <PanelTitle>Keep these questions</PanelTitle>
      <PanelNote>Create an account or sign in, choose your organization, and confirm to keep your rooms.</PanelNote>
      <ZoomKeepEntry code={room.code} disabled={busy} onBusyChange={setBusy} />
      <PanelNote>{ZOOM_LIFETIME_SENTENCE}</PanelNote>
      <ZoomLinks origin={origin} />
    </Stack></PanelPane></Panel>
    {/* The last card, on both meeting platforms (owner, `2026-10-06`: "move it
        to the bottom … below Keep these questions"). Shown wherever the panel
        runs: hiding it on a second screen needed the panel to know it was one,
        and it cannot — Zoom's desktop panel is a top-level webview just like a
        browser (L3 review rounds 1 and 2).
        In Meet since the same day. The handoff was already vendor-generic: the
        Server Action posts to `/embed/meet`, so `requireZoomHost` reads the
        Meet credential, and `/h` signs that browser in as the same host on the
        Zoom surface — the one a link can open, as for a ChatGPT host. Meet
        presents on its main stage and keeps this panel, so the link is for a
        second screen or a phone, not for presenting. */}
    {open && <Panel><PanelPane><Stack>
      <PanelTitle>Admin link</PanelTitle>
      <PanelNote>{vendor === "zoom"
        ? "Opens this panel on your other screen or phone, so you can approve questions and launch surveys while Zoom shows the wall. Get it before you present: presenting turns this panel into the wall."
        : "Opens this panel on your other screen or phone, so you can approve questions and launch surveys from there while the call shows the wall."}</PanelNote>
      <PanelNote><strong>Keep it to yourself.</strong> {HOST_ADMIN_LINK_WARNING}</PanelNote>
      <ZoomHostLinkEntry disabled={busy} onBusyChange={setBusy} />
    </Stack></PanelPane></Panel>}
    {open && <Overlay presentation="dialog" label="Close this Q&A" open={closing} undismissable={busy} onClose={() => { if (!busy) setClosing(false); }}
      title={<PanelTitle>Close {room.name}?</PanelTitle>} closeDisabled={busy}>
      <Stack>
        <PanelNote>Nobody can ask or vote after you close it. Its {room.questionCount} {room.questionCount === 1 ? "question stays" : "questions stay"} readable for {ZOOM_CLOSED_RETENTION_SECONDS / 86400} days unless you keep the room.</PanelNote>
        {closeError && <div role="status"><FieldError>{closeError}</FieldError></div>}
        {/* The destructive tier for the action this dialog exists for, and
            Keep it open as its Cancel: ghost, like every Cancel, and holding
            the initial focus, so Enter or a stray tap keeps the room open. */}
        <Cluster>
          <Btn variant="danger" disabled={busy} onClick={() => void close()}>{busy ? "Closing…" : "Close room"}</Btn>
          <Btn variant="ghost" data-overlay-autofocus disabled={busy} onClick={() => setClosing(false)}>Keep it open</Btn>
        </Cluster>
      </Stack>
    </Overlay>}
  </Screen>;
}
