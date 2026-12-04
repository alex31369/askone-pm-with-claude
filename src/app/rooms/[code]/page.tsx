import { recipientHash } from "@/lib/close-email";
import { emailConfigured } from "@/lib/mail";
import { feedOptions } from "@/lib/feed";
import { notFound, redirect } from "next/navigation";
import { HostRoom } from "@/components/screens/HostRoom";
import { joinCode } from "@/lib/qr";
import { requestOrigin } from "@/lib/request";
import { currentCaller } from "@/lib/session";
import { hostRoomView } from "@/lib/rooms";

/** One room, for a member of the workspace that owns it: the code, the QR, the
 *  projector, the questions, the moderation queue, and — for an administrator —
 *  the control that stops or restarts participation.
 *
 *  A room belonging to someone else 404s exactly like a code that is not a
 *  room: `hostRoomView` resolves the room first and checks membership of the
 *  workspace that owns it. */
export const metadata = { robots: { index: false, follow: false } };

export const dynamic = "force-dynamic";

export default async function HostRoomPage({ params, searchParams }: { params: Promise<{ code: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { code } = await params;
  if (!/^[A-Za-z0-9]{6}$/.test(code)) notFound();

  const caller = await currentCaller();
  // Back to this room after sign-in: every API and MCP reply's `host_url` and
  // the close email link here (`clerk-production` skill,
  // sessions-and-front-door.md; 2026-11-07 adoption pass).
  if (!caller) redirect(`/sign-in?redirect_url=${encodeURIComponent(`/rooms/${code}`)}`);

  const query = await searchParams;
  const feedView = query.view === "audience" || query.view === "answered" ? query.view : "moderate";
  const options = feedOptions(query, feedView);
  const view = await hostRoomView(code, options, feedView);
  if (!view) notFound();

  // The close-email receipt arrives with the view, read in the same parallel
  // batch rather than after it.
  const receipt = view.closeReceipt;
  const origin = await requestOrigin();
  const join = await joinCode(`${origin}/r/${view.room.code}`);

  return (
    <HostRoom
      room={view.room}
      questions={view.questions}
      aiRejectedQuestions={view.aiRejectedQuestions}
      aiRejectedCount={view.aiRejectedCount}
      aiModerationPaused={view.aiModerationPaused}
      surveys={view.surveys}
      report={view.report}
      options={options}
      view={feedView}
      nextCursor={view.nextCursor}
      workspace={view.workspace}
      code={join}
      emailSent={receipt?.status === "sent"}
      canRetryEmail={receipt?.recipient_hash === recipientHash(caller.userId)}
      emailConfigured={emailConfigured()}
    />
  );
}
