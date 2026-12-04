import type { ModerationMode } from "./rooms";
import { banTimeLeft } from "./ban";

export const NAME_MODERATION_REFUSAL = "That name wasn’t accepted. Try another.";
export const NAME_MODERATION_SANCTION = "That name breaks the rules. Naming is unavailable for 24 hours.";
export const NAME_MODERATION_BLOCKED = "Naming is unavailable because a name broke the rules.";

export function nameModerationBlockedMessage(expiresAt: string | null, now = new Date()): string {
  return expiresAt
    ? `${NAME_MODERATION_BLOCKED} You can add a name again ${banTimeLeft(expiresAt, now)}.`
    : `${NAME_MODERATION_BLOCKED} You can add a name again after the 24-hour block ends.`;
}

/* One copy of the three sentences a host chooses between, because there are two
   places to choose: the New room form and the room's own console. Two copies
   drift, and these are the only words that say what will happen to an
   audience's questions — the testing policy: when a claim lives in two places,
   pin that they agree rather than pinning each alone.

   The order is the escalation ladder the owner asked for (`2026-09-21`) — no
   review, machine review, human review — not the order the enum happens to be
   declared in. */
export const MODERATION_CHOICES = [
  {
    mode: "none",
    title: "No moderation",
    hint: "Questions appear on the screen the moment they are asked.",
  },
  {
    mode: "ai",
    title: "AI moderation",
    badge: "Recommended",
    hint: "An AI reads every question first and hides abuse and spam. Anything it is unsure about waits for you.",
    more: {
      title: "What the AI checks",
      /* Written from the classifier's own criteria (`moderation-ai.ts`), and it
         has to keep saying the second paragraph: a host who believes the AI
         enforces topicality will choose it for the wrong reason and then read
         the room's off-topic questions as a failure. */
      body: [
        "It hides questions that are abusive, vulgar, hostile or harassing, advertising or spam, and empty noise — repeated characters, keyboard mashing, a string of digits.",
        "It never judges whether a question is on topic. That stays yours, and a room ranked by votes already sinks what nobody wants answered.",
        "When it is not confident, or a question uses a word from our short list of offensive words it is known to miss, the question waits for you instead of being hidden.",
      ],
    },
  },
  {
    mode: "manual",
    title: "Human moderation",
    hint: "Every question waits for you or a moderator before anyone sees it.",
  },
] as const satisfies readonly { mode: ModerationMode; title: string; hint: string; badge?: string;
  more?: { title: string; body: readonly string[] } }[];

/** The one-line statement of a room's current mode, for a caller who cannot
 *  change it and therefore never sees the chooser. */
export function moderationSummary(mode: ModerationMode): string {
  return MODERATION_CHOICES.find(choice => choice.mode === mode)?.hint ?? "";
}

/** The verb in the confirmation's primary button — "Use AI moderation". */
export function moderationVerb(mode: ModerationMode): string {
  return mode === "none" ? "no moderation" : mode === "manual" ? "human moderation" : "AI moderation";
}
