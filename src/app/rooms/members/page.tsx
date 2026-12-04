import { permanentRedirect } from "next/navigation";

/** The destination owns authorization; old bookmarks retain a permanent path. */
export default function MembersPage() {
  permanentRedirect("/rooms");
}
