import { Empty, EmptyBody, EmptyFine, EmptyTitle, Screen } from "@/components/kit";

/** A code that is wrong, or a room that has closed — the two look the same from
 *  outside, on purpose. */
export default function NotFound() {
  return (
    <Screen>
      <Empty center>
        <EmptyTitle small>This room isn&rsquo;t open.</EmptyTitle>
        <EmptyBody small>
          Check the code on the screen at the front of the room — six characters, no spaces.
        </EmptyBody>
        <EmptyFine>A room&rsquo;s code stops working when the host closes it.</EmptyFine>
      </Empty>
    </Screen>
  );
}
