"use client";
import { useEffect, useRef, useState, useTransition } from "react";
import { createToken, loadApiTokens, revokeToken, type TokenState } from "@/app/token-actions";
import { attempt } from "@/lib/action-call";
import { mintTokenInput } from "@/lib/api-contract";
import type { TokenSummary } from "@/lib/api-tokens";
import { Overlay, type OverlayHandle } from "@/components/kit/Overlay";
import { Btn, Cluster, Field, FieldGroup, FieldError, FieldLine, Label, MonoAction, Panel, PanelNote, PanelPane, ProfilePage, ProfileSection, Stack } from "@/components/kit";

export function ApiTokens({ tokens: initialTokens = [] }: { tokens?: TokenSummary[] }) {
  const [state, setState] = useState<TokenState>({});
  const [tokens, setTokens] = useState(initialTokens);
  const [loaded, setLoaded] = useState(initialTokens.length > 0);
  const [pending, start] = useTransition();
  const [copied, setCopied] = useState(false);
  // The head's close button on the once-shown secret: before the token is
  // copied, the first press warns and only a second press discards it (the
  // design method's rule for a secret shown once).
  const [warnClose, setWarnClose] = useState(false);
  const [name, setName] = useState("");
  const requestId = useRef<string | null>(null);
  const secretDialog = useRef<OverlayHandle>(null);
  const revokeDialog = useRef<OverlayHandle>(null);
  const [revoking, setRevoking] = useState<TokenSummary | null>(null);
  // Which section a message belongs to: a create's beside the name field, a
  // load's or a revoke's beside the list it describes.
  const [source, setSource] = useState<"create" | "list">("list");
  async function refreshTokens() {
    const result = await attempt(() => loadApiTokens());
    setLoaded(true);
    if ("tokens" in result && result.tokens) setTokens(result.tokens);
    return result;
  }
  useEffect(() => {
    let active = true;
    start(async () => {
      const result = await attempt(() => loadApiTokens());
      if (!active) return;
      setLoaded(true);
      setState(result);
      if ("tokens" in result && result.tokens) setTokens(result.tokens);
    });
    return () => { active = false; };
  }, []);
  async function mint(form: FormData) {
    requestId.current ??= crypto.randomUUID();
    form.set("id", requestId.current);
    form.set("scopes", "rooms:read");
    form.append("scopes", "rooms:write");
    const parsed = mintTokenInput.safeParse({ id: requestId.current, name: form.get("name"), scopes: form.getAll("scopes") });
    setSource("create");
    if (!parsed.success) { setState({ error: "Enter a name of 1–80 characters without control characters." }); return; }
    setCopied(false);
    const result = await attempt(() => createToken(form));
    setState(result);
    if ("tokens" in result && result.tokens) setTokens(result.tokens);
    if ("plaintext" in result && result.plaintext) {
      requestId.current = null;
      const refreshed = await refreshTokens();
      if ("error" in refreshed && refreshed.error) {
        setState(previous => ({ ...previous, error: refreshed.error }));
      }
    }
  }
  const message = <>{!state.plaintext && state.error && <FieldError>{state.error}</FieldError>}
    {state.success && <div role="status"><PanelNote>{state.success}</PanelNote></div>}</>;
  return <ProfilePage title="API tokens">
    <ProfileSection label="New token">
      <PanelNote>New tokens can read this organization's rooms, pending and visible questions, written answers and aggregate survey results. They can create, open, reopen and close rooms; add, launch and close surveys and choose whether closed results stay on screens; approve or hide waiting questions; and mark questions answered with optional text. Scopes: rooms:read and rooms:write.</PanelNote>
      <PanelNote>Existing read-only tokens keep read access. To let an integration change rooms, create a new token and replace its read-only token.</PanelNote>
      <Field as="form" inline stacked action={form => start(() => mint(form))}
        input={<FieldGroup label="Token name"><FieldLine name="name" aria-label="Token name" required maxLength={80} value={name}
          disabled={pending} placeholder="My FAQ assistant" onChange={event => { setName(event.target.value); requestId.current = null; }} /></FieldGroup>}
        send={<Cluster><Btn type="submit" variant="primary" disabled={pending || !name.trim()}>{pending ? "Saving…" : "Create token"}</Btn></Cluster>} />
      {/* 2026-09-20: the server shows this token once and `onClose` drops it, so
          Escape or a backdrop click left the administrator with a live token
          they can no longer configure anything with — only revoke. Dismissal
          is refused while the plaintext is on screen; Copy and Done remain. */}
      <Overlay ref={secretDialog} presentation="dialog" label="New API token" open={!!state.plaintext}
        undismissable={!!state.plaintext} title={<Label bright>New API token</Label>}
        onCloseRequest={() => {
          if (copied || warnClose) return true;
          setWarnClose(true);
          return false;
        }}
        onClose={() => { setState({}); setName(""); setCopied(false); setWarnClose(false); }}>
      {state.plaintext && <Stack>
        <PanelNote>This is the only time this token is shown; copy it before closing.</PanelNote>
        {warnClose && !copied && <div role="alert"><FieldError>You haven’t copied this token. Closing loses it for good; press close again to discard it.</FieldError></div>}
        <FieldLine aria-label="New API token" value={state.plaintext} readOnly autoComplete="off" data-clarity-mask="true" />
        <Cluster><Btn type="button" variant="primary" data-overlay-autofocus onClick={async () => {
          try { await navigator.clipboard.writeText(state.plaintext!); setCopied(true); }
          catch { setState(previous => ({ ...previous, error: "Copy failed. Select and copy the token above." })); }
        }}>{copied ? "Copied" : "Copy token"}</Btn>
          <Btn type="button" variant="ghost" onClick={() => secretDialog.current?.close()}>Done</Btn></Cluster>
        {state.error && <FieldError>{state.error}</FieldError>}
      </Stack>}
      </Overlay>
      {source === "create" && message}
    </ProfileSection>
    <ProfileSection label="Active tokens">
      {source === "list" && message}
      {!loaded && <PanelNote>Loading API tokens…</PanelNote>}
      {loaded && tokens.length === 0 && !state.error && <PanelNote>No active API tokens.</PanelNote>}
      {tokens.map(token => <Panel key={token.id}><PanelPane><Stack>
        <Label bright>{token.name}</Label>
        <PanelNote>{token.scopes.includes("rooms:write") ? "Can read and change rooms" : "Read-only"}</PanelNote>
        <PanelNote>ask_{token.kid.slice(0, 8)}… · Created {new Date(token.created_at).toISOString().slice(0, 10)} · Last used {token.last_used_at ? new Date(token.last_used_at).toISOString().slice(0, 10) : "Never"}</PanelNote>
        <MonoAction type="button" btn danger aria-disabled={pending || undefined}
          onClick={() => { if (!pending) setRevoking(token); }}>Revoke</MonoAction>
      </Stack></PanelPane></Panel>)}
      <Overlay ref={revokeDialog} presentation="dialog" label="Revoke API token" open={!!revoking}
        title={revoking && <Label bright>Revoke {revoking.name}?</Label>} closeDisabled={pending}
        onClose={() => setRevoking(null)}>
        {revoking && <>
          <PanelNote>Anything using this token will lose access immediately.</PanelNote>
          <Cluster>
            <MonoAction type="button" btn danger disabled={pending} onClick={() => {
              const token = revoking;
              revokeDialog.current?.close();
              setSource("list");
              start(async () => {
                const form = new FormData(); form.set("id", token.id);
                const result = await attempt(() => revokeToken(form));
                setState(result);
                if ("tokens" in result && result.tokens) setTokens(result.tokens);
                if ("success" in result && result.success) {
                  setTokens(previous => previous.filter(item => item.id !== token.id));
                }
              });
            }}>Revoke token</MonoAction>
            <Btn type="button" variant="ghost" data-overlay-autofocus onClick={() => revokeDialog.current?.close()}>Cancel</Btn>
          </Cluster>
        </>}
      </Overlay>
    </ProfileSection>
  </ProfilePage>;
}
