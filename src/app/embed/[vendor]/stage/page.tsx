import { notFound } from "next/navigation";
import { EmbedControls } from "@/components/screens/EmbedSession";
import { ProjectorScreen } from "@/components/screens/ProjectorScreen";
import { embedRoomCode, embedVendor } from "@/lib/embed";
import { projectorView } from "@/lib/rooms";
import { joinCode } from "@/lib/qr";
import { requestOrigin } from "@/lib/request";

export const dynamic = "force-dynamic";
export default async function EmbedStage({ params, searchParams }: {
  params: Promise<{ vendor: string }>; searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const vendor = embedVendor.safeParse((await params).vendor);
  const code = embedRoomCode.safeParse((await searchParams).code);
  if (!vendor.success || !code.success) notFound();
  const view = await projectorView(code.data);
  if (!view) notFound();
  const origin = await requestOrigin();
  const join = await joinCode(`${origin}/r/${view.room.code}`, false);
  // The meeting's stage frame is taller than the wall and the page under it
  // follows the viewer's theme, so a light strip showed below a dark wall in
  // Meet (owner, 2026-10-03). The stage owns a dark ground and centres the wall.
  return <div className="stage-wall" data-theme="dark">
    {vendor.data === "zoom" && <EmbedControls vendor="zoom" code={view.room.code} stage origin={origin} />}
    <ProjectorScreen {...view} code={join} compact />
  </div>;
}
