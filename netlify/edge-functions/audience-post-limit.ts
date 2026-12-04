import type { Config } from "@netlify/edge-functions";

/* The audience surface — `/r/<code>`, the public room page.

   600 POSTs a minute per IP: a flood guard sized for a hall, not for a person.
   A room of a hundred phones on the venue's Wi-Fi is one address, and the
   moment the speaker says "upvote the one you want" it sends a hundred POSTs
   in ten seconds; sixty would refuse most of them, on stage. Per-person
   fairness is not the edge's job — that is the per-actor limit keyed by the
   anonymous token, inside the action, still Phase 4.

   Same shape as `host-post-limit.ts`; see there for why a passthrough, why
   inline config, and why `onError: "bypass"`. */

export const AUDIENCE_POSTS_PER_MINUTE = 600;

export default async () => {};

export const config: Config = {
  path: ["/r/*", "/embed/*"],
  method: ["POST"],
  onError: "bypass",
  rateLimit: { windowLimit: AUDIENCE_POSTS_PER_MINUTE, windowSize: 60, aggregateBy: ["ip", "domain"] },
};
