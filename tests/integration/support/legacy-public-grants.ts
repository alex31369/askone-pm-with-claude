// Debt, not design: these pre-011 grants rely on deny-all RLS and invoker
// views/functions; hardening them is open work.
// Keep this literal: discovering the exemptions from the catalog would silently
// admit the next granted object. Grant removals must update this ratchet too.
export const LEGACY_GRANTED_TABLES = [
  "workspaces",
  "rooms",
  "participants",
  "questions",
  "votes",
  "participant_bans",
  "action_limits",
  "close_emails",
] as const;

export const LEGACY_GRANTED_VIEWS = ["room_stats"] as const;

export const LEGACY_GRANTED_FUNCTIONS = [
  "public.cast_vote(uuid,uuid)",
  "public.claim_close_email(uuid,text,text)",
  "public.consume_action_limit(uuid,text,text,integer)",
  // `join_room` and `lock_participant` left this list on 2026-09-19 (J2). Making
  // bans expire replaced both — they are the two functions every ban check runs
  // through — and the replacements revoke `anon` and `authenticated` EXECUTE
  // rather than inheriting the pre-011 grant. Debt shrank again, for the same
  // reason `question_feed` left below: `create or replace` keeps existing
  // grants, so the revoke is deliberate rather than incidental. Measured on the
  // development catalog before this line was edited, because the assertion
  // stops at the first failure and would have hidden the second.
  // K1c replaces open_room/reopen_room with defaulted branding arguments and
  // revokes public-role EXECUTE. Their former signatures no longer exist.
  // K2 does the same for ask_question: the quota-bearing replacement is
  // service-only, so its four-argument predecessor is no longer legacy debt.
  // `question_feed` left this list on 2026-09-19 (J1c). Adding the written
  // answer replaced the function, and the replacement revokes `anon` and
  // `authenticated` EXECUTE rather than inheriting the pre-011 grant. Debt
  // shrank; the ratchet is updated because it pins the exemptions exactly, in
  // both directions, which is what made the change visible in the first place.
  // `set_participant_name` left this list on 2026-09-21 (K7). Screening the
  // display name replaced the function — it now refuses while a live name
  // block exists — and the replacement revokes `public`, `anon` and
  // `authenticated` EXECUTE rather than inheriting the pre-011 grant. The
  // write is a Server Action against the service key, so no role outside it
  // ever needed the grant. Debt shrank; never re-grant to make this pass.
  "public.set_question_pinned(uuid,uuid,boolean)",
  "public.set_vote(uuid,uuid,boolean)",
  "public.toggle_vote(uuid,uuid)",
] as const;
