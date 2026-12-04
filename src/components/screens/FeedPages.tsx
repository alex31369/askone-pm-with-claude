import { Btn, Cluster } from "@/components/kit";
import { questionFeedHref, type FeedOptions, type MemberFeedView } from "@/lib/feed";

export function FeedPages({ base, cursor, nextCursor, sort = "top", view = "moderate" }: {
  base: string; cursor: string | null; nextCursor: string | null; sort?: FeedOptions["sort"]; view?: MemberFeedView;
}) {
  if (!cursor && !nextCursor) return null;
  return <nav aria-label="Question pages"><Cluster>
    {cursor && <Btn variant="ghost" size="sm" href={questionFeedHref(base, { sort, cursor: null }, view)}>First questions</Btn>}
    {nextCursor && <Btn variant="ghost" size="sm" href={questionFeedHref(base, { sort, cursor: nextCursor }, view)}>Next questions</Btn>}
  </Cluster></nav>;
}
