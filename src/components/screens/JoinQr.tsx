"use client";

import { useState, type ReactNode } from "react";
import { Cluster, MonoAction, Qr, QrActions, QrUrl, Stack } from "@/components/kit";
import type { JoinCode } from "@/lib/qr";
import { CopyLink } from "./CopyLink";

/** The join link as a square people can point a camera at.
 *
 *  Shown on request: the code in the marquee is the thing to read from the back
 *  row, and a QR competing with it is a second signature. One tap brings it up,
 *  with the two things a host actually wants — the link on the clipboard, and
 *  the image on disk for a slide. */
export function JoinQr({
  code,
  large,
  fileName,
  actions,
}: {
  code: JoinCode;
  large?: boolean;
  /** What the downloaded PNG is called — the room's code. */
  fileName: string;
  /** Related join-link actions stay in one stable row above the revealed QR. */
  actions?: ReactNode;
}) {
  const [shown, setShown] = useState(false);

  if (!shown && !actions) {
    return <MonoAction onClick={() => setShown(true)}>Show QR</MonoAction>;
  }

  const qr = (
    <Qr code={code} large={large}>
      <QrActions>
        {!actions && <CopyLink url={code.url} />}
        <MonoAction href={code.png} download={`askone-${fileName}.png`}>
          Download PNG
        </MonoAction>
        {!actions && <MonoAction onClick={() => setShown(false)}>Hide</MonoAction>}
      </QrActions>
      <QrUrl>{code.url.replace(/^https?:\/\//, "")}</QrUrl>
    </Qr>
  );
  if (!actions) return qr;
  return <Stack><Cluster><CopyLink url={code.url} />
    <MonoAction aria-expanded={shown} onClick={() => setShown(!shown)}>{shown ? "Hide QR" : "Show QR"}</MonoAction>
    {actions}
  </Cluster>{shown && qr}</Stack>;
}
