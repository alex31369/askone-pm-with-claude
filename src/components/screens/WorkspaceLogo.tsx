"use client";
import { useEffect, useRef, useState, useTransition } from "react";
import { loadWorkspaceLogo, saveWorkspaceLogo, type LogoState } from "@/app/logo-actions";
import { attempt } from "@/lib/action-call";
import { Btn, Cluster, FieldError, PanelNote, ProfilePage, ProfileSection } from "@/components/kit";
import { RoomBrand, RoomLogo } from "@/components/kit/RoomBrand";

/** `logoKey` is the key when the caller already knows it, and `undefined` — the
 *  production case — when nobody does yet. The distinction is the whole point:
 *  `null` is a *verdict* ("this organization has no logo") and until the load
 *  returns there is no verdict to state. Nothing in the app supplies the prop;
 *  the switcher renders `<WorkspaceLogo />` because putting the key there would
 *  mean an extra `workspace_logos` read on every member page, five seconds
 *  apart forever, to shorten one round trip on a panel an admin opens rarely.
 *  It stays because a static render is the only place the either/or below can
 *  be pinned, and that either/or is what gate 6 caught in a browser at nine and
 *  a half minutes (`2026-09-20`). */
export function WorkspaceLogo({ logoKey: initialLogoKey }: { logoKey?: string | null }) {
  const [state, setState] = useState<LogoState>({});
  const [logoKey, setLogoKey] = useState(initialLogoKey ?? null);
  const [known, setKnown] = useState(initialLogoKey !== undefined);
  const [pending, start] = useTransition();
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<string>();
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    let active = true;
    start(async () => {
      const result = await attempt(() => loadWorkspaceLogo());
      if (!active) return;
      setState(result);
      // Only a load that answered is a verdict. A refusal leaves the question
      // open and says so, rather than reporting the answer it failed to get.
      if ("logoKey" in result) { setLogoKey(result.logoKey ?? null); setKnown(true); }
    });
    return () => { active = false; };
  }, []);
  useEffect(() => {
    if (!file) { setPreview(undefined); return; }
    setPreview(undefined);
    let active = true;
    const reader = new FileReader();
    reader.addEventListener("load", () => {
      if (active && typeof reader.result === "string") setPreview(reader.result);
    });
    reader.readAsDataURL(file);
    return () => {
      active = false;
      if (reader.readyState === FileReader.LOADING) reader.abort();
    };
  }, [file]);
  return <ProfilePage title="Organization logo" intro={<PanelNote>On Premium, your logo sits above the room’s name on the audience page and on the wall, in place of our AskOne line. Plan changes take effect the next time a room opens.</PanelNote>}>
  <form action={form => start(async () => {
    if (form.get("intent") !== "remove") {
      if (!file) return;
      // React resets native file inputs when a form action resolves, including
      // refusals. Keep the selected File available for a retry after an error.
      form.set("logo", file);
    }
    const result = await attempt(() => saveWorkspaceLogo({}, form));
    setState(result);
    if ("saved" in result && result.saved) {
      if ("logoKey" in result) setLogoKey(result.logoKey ?? null);
      setKnown(true);
      setFile(null);
      if (input.current) input.current.value = "";
    }
  })} className="logo-settings">
    <ProfileSection label="In your rooms">
    {/* What the audience sees right now, which is one of two things and never
        both: the paid letterhead, or our own line. Rendering the pair is what
        reproduces that either/or after the two were split apart on
        `2026-09-20` — `RoomLogo` is empty without a key and `RoomBrand` is
        empty with one, so exactly one of these is ever visible here. */}
    {known ? <><RoomLogo logoKey={logoKey} /><RoomBrand preview logoKey={logoKey} /></>
      : <PanelNote>Loading the organization logo…</PanelNote>}
    </ProfileSection>
    <ProfileSection label="Change logo">
    {/* The logo lands on the dark audience page and on the wall, which is always
        dark whatever the visitor's theme. A JPEG, or a PNG
        with a baked-in white ground, therefore renders as a white card on a dark
        screen — which is what the owner's first real upload did on `2026-09-21`.
        Say so here, where the file is chosen. */}
      <PanelNote>Logo: PNG, JPEG or WebP; up to 256 KB and 1024 pixels. It appears on dark screens and on the wall, so a transparent PNG works best.</PanelNote>
    <input ref={input} type="file" name="logo" aria-label="Choose logo" hidden
      accept="image/png,image/jpeg,image/webp" disabled={pending} onChange={event => {
        setFile(event.target.files?.[0] ?? null); setState({});
      }} />
    <Cluster><Btn type="button" variant="ghost" disabled={pending} onClick={() => input.current?.click()}>Choose logo</Btn>
      {file && <PanelNote>{file.name}</PanelNote>}
      {preview && <span className="room-brand">
        {/* Local preview only; the saved organization logo stays above. */}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={preview} alt="Selected logo preview" />
      </span>}
    </Cluster>
    <Cluster><Btn type="submit" name="intent" value="upload" variant="primary" disabled={pending || !file}>Upload logo</Btn>
      {logoKey && <Btn type="submit" name="intent" value="remove" variant="ghost" disabled={pending}>Remove logo</Btn>}</Cluster>
    {state.error && <FieldError>{state.error}</FieldError>}
    {state.saved && <PanelNote>Logo settings saved.</PanelNote>}
    </ProfileSection>
  </form></ProfilePage>;
}
