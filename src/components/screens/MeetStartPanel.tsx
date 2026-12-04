"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { FieldError, Panel, PanelHead, PanelNote, PanelPane, PanelTitle, PanelVendor, Screen, Stack } from "@/components/kit";
import { useShownTheme } from "@/components/ThemeSwitch";
import { loadGoogleIdentity, type GoogleAccountsId, type GoogleCredentialResponse } from "@/lib/google-identity-client";
import { MEET_SIGN_IN_MESSAGES, ZOOM_LIFETIME_SENTENCE, type MeetSignInStatus } from "@/lib/zoom-policy";
import { EmbedPickerForm } from "./EmbedSession";
import { MeetingLegal } from "./MeetingLegal";
import { ANONYMOUS_HOST_IDENTITY_NOTE, ANONYMOUS_HOST_NO_ACCOUNT } from "@/lib/anonymous-host-copy";

/** The page that embeds the Meet add-on's side panel. */
const MEET_PARENT_ORIGIN = "https://meet.google.com";

/** Where the panel gets its nonce and sends Google's credential. */
export const MEET_NONCE_PATH = "/embed/meet/sign-in/nonce";
export const MEET_SIGN_IN_PATH = "/embed/meet/sign-in";

/** How long a successful sign-in may take to turn into the start screen
 *  before the panel says the cookie was not kept. */
const SIGNED_IN_WAIT_MS = 8_000;

async function mintNonce(): Promise<{ nonce: string; expiresIn: number }> {
  const response = await fetch(MEET_NONCE_PATH, { method: "POST", credentials: "same-origin", cache: "no-store" });
  if (response.status === 404) throw new Error("unavailable");
  const body: unknown = await response.json().catch(() => null);
  if (!response.ok || !body || typeof body !== "object" || !("nonce" in body) || typeof body.nonce !== "string"
    || !("expiresIn" in body) || typeof body.expiresIn !== "number") throw new Error("nonce");
  return { nonce: body.nonce, expiresIn: body.expiresIn };
}

async function postCredential(credential: string): Promise<MeetSignInStatus> {
  try {
    const response = await fetch(MEET_SIGN_IN_PATH, { method: "POST", credentials: "same-origin", cache: "no-store",
      headers: { "content-type": "application/json" }, body: JSON.stringify({ credential }) });
    const body: unknown = await response.json().catch(() => null);
    const status = body && typeof body === "object" && "status" in body ? body.status : null;
    return typeof status === "string" ? status as MeetSignInStatus : "retry";
  } catch { return "retry"; }
}

/** The Meet panel before its host has signed in (owner, 2026-10-02; Google
 *  Identity Services since 2026-10-06). Google's Marketplace review requires
 *  a Meet add-on to show the One Tap prompt and the official Sign in with
 *  Google button as its fallback, so both come from Google's own library.
 *
 *  One Tap uses Google's default rendering, not FedCM: Google's Meet add-on
 *  guide says FedCM sign-in is unavailable for Meet add-ons and to keep the
 *  default prompt (developers.google.com/workspace/meet/add-ons/guides/
 *  sign-in-guide), and FedCM in a cross-site frame needs an
 *  `allow="identity-credentials-get"` that Meet's frame is not documented to
 *  grant. Where One Tap cannot appear (third-party cookies off, Safari), the
 *  button still works: it signs in through Google's own pop-up.
 *
 *  Each Google initialization carries a nonce from our server, bound to this
 *  browser by an HttpOnly cookie (`/embed/meet/sign-in/nonce`); the credential
 *  Google returns is posted to `/embed/meet/sign-in`, which checks it and sets
 *  the Meet host cookie. A refused attempt spends the nonce, so the panel asks
 *  for a new one before the next try. */
export function MeetStartPanel({ clientId, origin }: {
  clientId: string;
  /** This request's origin, for the Privacy and Terms addresses shown as text. */
  origin: string;
}) {
  const router = useRouter();
  const theme = useShownTheme();
  const slot = useRef<HTMLDivElement>(null);
  const google = useRef<GoogleAccountsId | null>(null);
  const alive = useRef(false);
  const posting = useRef(false);
  const arming = useRef<Promise<void> | null>(null);
  const renewal = useRef<number | undefined>(undefined);
  const stall = useRef<number | undefined>(undefined);
  const onCredential = useRef<(response: GoogleCredentialResponse) => void>(() => {});
  // Bumped whenever Google is initialized with a new nonce: the button is
  // drawn again so it can only ever return a credential for the current one.
  const [armed, setArmed] = useState(0);
  const [state, setState] = useState<"loading" | "ready" | "signing-in" | "failed">("loading");
  const [message, setMessage] = useState<string | null>(null);

  /** A fresh nonce, then Google initialized with it. One at a time, so the
   *  cookie and Google's configuration can never name different nonces. */
  function arm(prompt: boolean): Promise<void> {
    arming.current ??= (async () => {
      const id = google.current;
      if (!id) return;
      const { nonce, expiresIn } = await mintNonce();
      if (!alive.current) return;
      id.initialize({
        client_id: clientId,
        callback: response => onCredential.current(response),
        nonce,
        ux_mode: "popup",
        context: "signin",
        // Nobody is signed in without choosing to: a host may be sharing their screen.
        auto_select: false,
        cancel_on_tap_outside: true,
        // The panel is a cross-origin frame inside Meet. GIS shows One Tap there
        // in its intermediate-iframe mode, which this field turns on; the old
        // `use_fedcm_for_prompt` is deprecated and ignored by Google, and Meet's
        // guide says FedCM sign-in is unavailable for add-ons (L12 review 1).
        allowed_parent_origin: [MEET_PARENT_ORIGIN],
      });
      setArmed(value => value + 1);
      if (prompt) id.prompt();
      // Renew before the nonce cookie lapses, so a panel left open keeps a working button.
      window.clearTimeout(renewal.current);
      renewal.current = window.setTimeout(() => void arm(false).catch(() => {}), Math.max(60, expiresIn - 120) * 1000);
    })().finally(() => { arming.current = null; });
    return arming.current;
  }

  onCredential.current = async ({ credential }) => {
    if (!credential || posting.current) return;
    posting.current = true;
    setMessage(null);
    setState("signing-in");
    const status = await postCredential(credential);
    if (!alive.current) return;
    if (status === "signed-in") {
      window.clearTimeout(renewal.current);
      google.current?.cancel();
      // The server render now finds the host cookie and replaces this panel.
      router.refresh();
      stall.current = window.setTimeout(() => {
        posting.current = false;
        setState("ready");
        setMessage(MEET_SIGN_IN_MESSAGES.cookies);
        void arm(false).catch(() => {});
      }, SIGNED_IN_WAIT_MS);
      return;
    }
    posting.current = false;
    setState("ready");
    if (status === "retry") { setMessage(MEET_SIGN_IN_MESSAGES.retry); return; }
    if (status === "unavailable") { setMessage(MEET_SIGN_IN_MESSAGES.unavailable); return; }
    setMessage(MEET_SIGN_IN_MESSAGES.again);
    await arm(false).catch(() => setMessage(MEET_SIGN_IN_MESSAGES.load));
  };

  useEffect(() => {
    alive.current = true;
    loadGoogleIdentity().then(async id => {
      if (!alive.current) return;
      google.current = id;
      await arm(true);
      if (alive.current) setState("ready");
    }).catch((error: unknown) => {
      if (!alive.current) return;
      setState("failed");
      setMessage(error instanceof Error && error.message === "unavailable" ? MEET_SIGN_IN_MESSAGES.unavailable : MEET_SIGN_IN_MESSAGES.load);
    });
    return () => {
      alive.current = false;
      window.clearTimeout(renewal.current);
      window.clearTimeout(stall.current);
      google.current?.cancel();
    };
    // Once per mount: `arm` reads refs and the client ID, which never changes here.
  }, []);

  useEffect(() => {
    const id = google.current, parent = slot.current;
    if (!armed || !id || !parent) return;
    id.renderButton(parent, {
      type: "standard",
      theme: theme === "light" ? "outline" : "filled_black",
      size: "large",
      text: "signin_with",
      shape: "rectangular",
      logo_alignment: "left",
      // Google draws 200–400px; as wide as the column allows.
      width: Math.round(Math.min(400, Math.max(200, parent.clientWidth))),
    });
  }, [armed, theme]);

  return <Screen compact measure><Panel>
    <PanelHead><PanelTitle>AskOne in Google Meet</PanelTitle></PanelHead>
    <PanelPane><Stack>
      <PanelNote>Collect and rank your audience&rsquo;s questions. AI reviews questions before they appear. <strong>{ANONYMOUS_HOST_NO_ACCOUNT}</strong></PanelNote>
      <PanelNote>Sign in with Google to start a Q&amp;A.</PanelNote>
      {state !== "failed" && <PanelVendor ref={slot} busy={state !== "ready"} />}
      {state === "signing-in" && <div role="status"><PanelNote>Signing you in…</PanelNote></div>}
      {message && <div role="status"><FieldError>{message}</FieldError></div>}
      <PanelNote>Google tells us only who you are. {ANONYMOUS_HOST_IDENTITY_NOTE.meet} {ZOOM_LIFETIME_SENTENCE} By signing in, you accept the{" "}
        <a href="/terms" target="_blank" rel="noopener noreferrer">Terms</a> and{" "}
        <a href="/privacy" target="_blank" rel="noopener noreferrer">Privacy Policy</a>.</PanelNote>
    </Stack></PanelPane>
    <PanelPane divided><Stack><PanelNote>Or join one</PanelNote><EmbedPickerForm vendor="meet" />
      <MeetingLegal origin={origin} />
    </Stack></PanelPane>
  </Panel></Screen>;
}
