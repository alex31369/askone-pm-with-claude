import { feedOptions } from "@/lib/feed";
import { notFound } from "next/navigation";
import { RoomPage } from "@/components/screens/RoomPage";
import { roomView } from "@/lib/rooms";
import { demoRoomCode } from "@/lib/demo-config";

/** A live room is never a cached page: every render asks the database.
 *  `cookies()` already makes it dynamic; this says so out loud.
 *
 *  The share card is deliberately **neutral** — no code, no room name, no host,
 *  no counts (owner, `2026-09-18`; the drawing and the reasons are in
 *  `opengraph-image.tsx` beside this file). It is static rather than derived
 *  from the room for a second reason worth stating where someone might undo it:
 *  a preview is read out of the **first server response**, so anything
 *  room-specific here would have to be fetched before the page streams, on the
 *  hot public path, for every scraper that ever touches the link. Static costs
 *  nothing and cannot leak.
 *
 *  `noindex` stays: a room's code is the only thing protecting it, so
 *  a crawler must never turn one into a search result. Not indexing and
 *  previewing well are different things — the audience is handed this link. */
const JOIN = "Ask a question and upvote the ones you want answered. No account needed.";

export const metadata = {
  title: "Join the Q&A",
  description: JOIN,
  robots: { index: false, follow: false },
};

export const dynamic = "force-dynamic";

/** The public room page. No account, no sign-in, nothing to install.
 *  An unknown code and a closed one look the same from outside. */
export default async function Room({ params, searchParams }: { params: Promise<{ code: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { code } = await params;
  if (!/^[A-Za-z0-9]{6}$/.test(code)) notFound();

  const query = await searchParams;
  const feedView = query.view === "answered" ? "answered" : "audience";
  const options = feedOptions(query, feedView);
  const view = await roomView(code, options, feedView);
  if (!view) notFound();

  /* Compared against the room's canonical code from the view, never the one in
     the URL: the route admits mixed case, so `/r/abc123` is the same room and
     must carry the same banner. */
  const demo = view.room.code === demoRoomCode();

  return (
    <RoomPage
      code={view.room.code}
      room={view.room}
      questions={view.questions}
      view={feedView}
      answeredCount={view.answeredCount}
      surveys={view.surveys}
      options={options}
      nextCursor={view.nextCursor}
      visitorName={view.visitorName}
      banned={view.banned}
      banExpiresAt={view.banExpiresAt}
      nameBlockedUntil={view.nameBlockedUntil}
      waitingOnModeration={view.waitingOnModeration}
      demo={demo}
    />
  );
}
