import { redirect } from "next/navigation";
import { HostRooms } from "@/components/screens/HostRooms";
import { listRooms } from "@/lib/rooms";

/** The console shows counts that move while the host watches them. */
export const dynamic = "force-dynamic";

/** `robots.txt` disallows `/rooms/` — with the slash, which does not match
 *  `/rooms` itself, so the dashboard was the one member screen a crawler was
 *  still invited to. Nothing leaks either way (a stranger is redirected to
 *  sign-in), but a member surface has no business in a search result. */
export const metadata = { title: "Your rooms", robots: { index: false, follow: false } };

/** The workspace's rooms. `proxy.ts` keeps a stranger off this route; this page
 *  checks again rather than trusting it, and every row it shows came out of a
 *  query scoped to the caller's workspace.
 *
 *  A moderator lands here too — `room:read` is the permission, and the controls
 *  that open and close rooms are gated separately on `room:manage`. */
export default async function RoomsPage({ searchParams }: { searchParams: Promise<{ after?: string }> }) {
  const cursor = (await searchParams).after ?? null;
  const rooms = await listRooms(cursor);
  if (!rooms) redirect("/sign-in");

  return (
    <HostRooms
      open={rooms.open}
      prepared={rooms.prepared}
      closed={rooms.closed}
      closedCount={rooms.closedCount}
      workspace={rooms.workspace}
      cursor={cursor}
      nextCursor={rooms.nextCursor}
    />
  );
}
