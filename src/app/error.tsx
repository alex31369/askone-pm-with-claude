"use client";

import { Btn, Empty, EmptyBody, EmptyFine, EmptyTitle, Screen } from "@/components/kit";

/** Where anything that still throws past a screen lands — a page of ours, not
 *  Next's. A call the edge refused is caught before it gets
 *  here (`src/lib/action-call.ts`); this is for the rest. It claims nothing it
 *  cannot know: the browser is told nothing about why. Composed from the kit,
 *  not designed. */
export default function ErrorPage({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <Screen>
      <Empty center>
        <EmptyTitle small>Something went wrong.</EmptyTitle>
        <EmptyBody small>Wait a moment and try again. If it keeps happening, reload the page.</EmptyBody>
        <Btn variant="primary" size="sm" onClick={reset}>
          Try again
        </Btn>
        <EmptyFine>Nothing you typed was sent anywhere it should not have been.</EmptyFine>
      </Empty>
    </Screen>
  );
}
