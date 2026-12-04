/** Claims a surface fed by the public room snapshot is not entitled to make.
 *
 *  The audience page and the projector both read `public_room_snapshot`, which
 *  withholds other people's `pending` questions — the projector passes no
 *  participant at all (`projectorView`, `src/lib/rooms.ts`). So neither screen
 *  can tell a room nobody has ever asked anything from a moderated room whose
 *  queue a moderator has not reached, and the second is the most ordinary state
 *  a moderated room is ever in.
 *
 *  Two families of sentence assume otherwise. One states the room's history is
 *  empty. The other promises the reader's question would be its first — an
 *  imperative, but a claim about the room all the same, and false in exactly
 *  the rooms the first one is.
 *
 *  Round 11 put the first family right on the member console. Round 12 found it
 *  still on the audience page and the wall, and took the *title*. Reading the
 *  code after the stage D sweep found it a third time: standing one line below
 *  that title dressed as an invitation, and on the wall's open state in wording
 *  round 12's own regex could not reach — "No questions yet" is not "no
 *  questions were asked", and that regex was already being run against the open
 *  state, which is how a guard and the defect it was aimed at shared a screen.
 *
 *  So it is pinned as the claim rather than as any phrase, and in one place
 *  rather than once per suite: the unit render and the browser run assert the
 *  same object, and the two surfaces cannot drift apart from each other.
 *
 *  A surface whose feed is **unfiltered** may say both, and one does: the
 *  moderator's console sees every pending question, so "the first question
 *  lands here" is true there (`ModeratedQuestions.tsx`). This belongs to the
 *  public pair only. (`2026-09-17`.) */
export const UNKNOWABLE_OF_A_FILTERED_FEED =
  /\bnobody\s+(?:has\s+|ever\s+)?asked\b|\bno\s+one\s+(?:has\s+)?asked\b|\bno\s+questions?\b|\bnever\s+asked\b|\bthe\s+first\s+(?:question|one)\b/i;
