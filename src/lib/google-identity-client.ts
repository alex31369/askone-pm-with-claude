import { GOOGLE_IDENTITY } from "./embed-policy";

/* Google Identity Services in the browser: the One Tap prompt and the official
   Sign in with Google button (developers.google.com/identity/gsi/web). Only
   the calls the Meet panel makes are typed. The library is Google's script,
   loaded on demand from the one URL the embed CSP allows (`GOOGLE_IDENTITY`),
   so a page that never signs anybody in never loads it. */

export type GoogleCredentialResponse = { credential?: string; select_by?: string };

/** `initialize`'s options, as `src/components/screens/MeetStartPanel.tsx` uses them. */
export type GoogleIdConfiguration = {
  client_id: string;
  callback: (response: GoogleCredentialResponse) => void;
  nonce: string;
  ux_mode: "popup";
  context: "signin";
  auto_select: boolean;
  cancel_on_tap_outside: boolean;
  /** Turns on One Tap's intermediate-iframe mode for an embedding page on these
   *  origins (Google's GIS reference). The panel is a cross-origin frame inside
   *  meet.google.com, so this is how One Tap is shown there. */
  allowed_parent_origin: string[];
};

export type GoogleButtonConfiguration = {
  type: "standard";
  theme: "outline" | "filled_blue" | "filled_black";
  size: "large";
  text: "signin_with";
  shape: "rectangular";
  logo_alignment: "left";
  width: number;
};

export type GoogleAccountsId = {
  initialize(config: GoogleIdConfiguration): void;
  prompt(): void;
  renderButton(parent: HTMLElement, options: GoogleButtonConfiguration): void;
  cancel(): void;
};

declare global {
  interface Window { google?: { accounts?: { id?: GoogleAccountsId } } }
}

let loading: Promise<GoogleAccountsId> | null = null;
/** A network that swallows the request rather than refusing it (a filtering
 *  DNS answers with a dead address) would otherwise leave the panel waiting
 *  for as long as the browser does; this is when it says so instead. */
export const GOOGLE_IDENTITY_LOAD_MS = 15_000;

/** Loads Google's script once per page. A failed load can be retried. The
 *  element is created by our own (nonce-trusted) bundle, which is what
 *  `'strict-dynamic'` admits; the URL is also listed for older CSP engines. */
export function loadGoogleIdentity(): Promise<GoogleAccountsId> {
  const ready = window.google?.accounts?.id;
  if (ready) return Promise.resolve(ready);
  loading ??= new Promise<GoogleAccountsId>((resolve, reject) => {
    const script = document.createElement("script");
    const fail = (reason: string) => { window.clearTimeout(timer); script.remove(); reject(new Error(reason)); };
    const timer = window.setTimeout(() => fail("google_identity_timeout"), GOOGLE_IDENTITY_LOAD_MS);
    script.src = GOOGLE_IDENTITY.script;
    script.async = true;
    script.onload = () => {
      window.clearTimeout(timer);
      const id = window.google?.accounts?.id;
      if (id) resolve(id); else reject(new Error("google_identity_missing"));
    };
    script.onerror = () => fail("google_identity_unreachable");
    document.head.appendChild(script);
  }).catch(error => { loading = null; throw error; });
  return loading;
}
