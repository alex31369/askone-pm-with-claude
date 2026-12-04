import { redirect } from "next/navigation";
import { Bar, Btn, Cluster, Page, PageHead, Panel, PanelCount, PanelHead, PanelNote, PanelPane, PanelSubtitle, PanelTitle, Screen, Stack } from "@/components/kit";
import { KeepAccount, KeepConfirmation } from "@/components/screens/ZoomKeep";
import { currentCaller } from "@/lib/session";
import { currentWorkspace } from "@/lib/rooms";
import { NotAllowed } from "@/lib/authz";
import { readZoomKeepTicket } from "@/lib/zoom-keep-cookie";
import { previewZoomKeep, ZoomKeepSignInRequired, ZoomKeepUnavailable, type ZoomKeepPreview } from "@/lib/zoom-keep";

export const dynamic = "force-dynamic";
export const metadata = { title: "Keep your rooms", robots: { index: false, follow: false } };

/** A member page. No Zoom/visitor credential or bearer ever enters its client
 * props. The cookie was set on /keep/receive before Clerk could redirect. */
export default async function KeepPage() {
  if (!await currentCaller()) redirect("/sign-up?redirect_url=%2Fkeep");
  const member = await currentWorkspace();
  const ticket = await readZoomKeepTicket();
  let preview: ZoomKeepPreview | null = null;
  let message = "";
  if (!ticket) message = "This keep link has expired or was already used. Get a new one from the AskOne panel in your meeting.";
  else if (!member) message = "Choose an organization where you can manage rooms to keep your Q&A.";
  else {
    try { preview = await previewZoomKeep(ticket); }
    catch (error) {
      if (error instanceof NotAllowed) message = "Choose an organization where you can manage rooms to keep your Q&A.";
      else if (error instanceof ZoomKeepUnavailable) message = "This keep link has expired or was already used. Get a new one from the AskOne panel in your meeting.";
      else if (error instanceof ZoomKeepSignInRequired) redirect("/sign-up?redirect_url=%2Fkeep");
      else throw error;
    }
  }
  return <Screen>
    <Bar live={!!preview?.openRoomCode} plan={member?.view.plan ?? ""} account={<KeepAccount />} />
    <Page><PageHead title={preview ? `Keep ${preview.roomCount} ${preview.roomCount === 1 ? "room" : "rooms"}` : "Keep your rooms"} />
      <Panel>
        <PanelHead><PanelTitle>Rooms to keep</PanelTitle></PanelHead>
        {preview && member ? <>
          {preview.rooms.map(room => <PanelPane key={room.code} divided><Cluster push>
            <PanelSubtitle>{room.name}</PanelSubtitle>
            <PanelCount>{room.questionCount} {room.questionCount === 1 ? "question" : "questions"}</PanelCount>
          </Cluster></PanelPane>)}
          <PanelPane divided><KeepConfirmation workspaceId={member.workspace.id} preview={preview} /></PanelPane>
        </> : <PanelPane><Stack><PanelNote>{message}</PanelNote><Btn variant="ghost" href="/rooms">Go to your rooms</Btn></Stack></PanelPane>}
      </Panel>
    </Page>
  </Screen>;
}
