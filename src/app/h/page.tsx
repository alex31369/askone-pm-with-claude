import { cookies } from "next/headers";
import { Btn, Empty, EmptyBody, EmptyFine, EmptyTitle, Screen } from "@/components/kit";
import { ZOOM_HANDOFF_COOKIE } from "@/lib/zoom-policy";
import { zoomHandoffUsable } from "@/lib/zoom-host";
import { openZoomHostControls } from "./actions";

export const dynamic = "force-dynamic";
export const metadata = { title: "Open your host controls", robots: { index: false, follow: false } };

/** The clean landing for a host-controls link. The code arrived in a cookie
 * (`/h/<code>`), and is spent only by the button below, so a link preview or
 * a prefetch that loaded this page has used nothing up. */
export default async function HostHandoffPage() {
  const code = (await cookies()).get(ZOOM_HANDOFF_COOKIE)?.value;
  const valid = !!code && await zoomHandoffUsable(code);
  return <Screen>
    <Empty center middle>
      {valid ? <>
        <EmptyTitle>Open your host controls here?</EmptyTitle>
        <EmptyBody>This opens the host controls for your AskOne room in this browser, so you can launch surveys and approve questions while the wall stays on screen.</EmptyBody>
        <form action={openZoomHostControls}><Btn variant="primary" type="submit">Open host controls</Btn></form>
        <EmptyFine>The link works once. Anyone you send it to could run your room, so open it only on your own devices.</EmptyFine>
      </> : <>
        <EmptyTitle>This link has expired or was already used.</EmptyTitle>
        <EmptyBody>Get a new host-controls link from the same place you got this one: Admin link at the bottom of your room’s panel in Zoom or Google Meet, or by asking ChatGPT for a new host link. Each link works once, within 10 minutes.</EmptyBody>
      </>}
    </Empty>
  </Screen>;
}
