-- A written answer belongs to an answered question, and nothing but
-- `save_question_answer` was keeping the two together. Writing an answer sets
-- `status='answered'` in the same transaction, but Mark unanswered
-- (`set_question_status`, answered -> approved) left `answer_body` standing, so
-- a question could be publicly not-answered and still display an answer.
--
-- The projector is where that stops being untidy and starts being a defect: it
-- ranks answered questions last precisely so a transcript cannot crowd out the
-- next question, and a question that has left `answered` is no longer covered
-- by that rule. It sorts to the front with the live queue while still costing
-- wall slots by the length of its text, so a 1000-character answer takes all
-- eight slots and every other question leaves the wall, behind a speaker, on a
-- question the host has just marked unanswered.
--
-- Clearing it here rather than gating four screens keeps the state unreachable
-- instead of merely unrendered, so no surface needs a rule about it. The
-- exclusion is deliberate and is the whole point of the branch: a move *to*
-- `answered` keeps the text, because that is the status the answer belongs to
-- and `save_question_answer` writes both together. Hidden questions need no
-- rule of their own, since `question_feed` drops them before any surface sees
-- them; clearing their text here is incidental rather than load-bearing.
create or replace function public.set_question_status(p_question_id uuid,p_room_id uuid,p_from text[],p_to text)
returns public.questions language plpgsql security invoker set search_path = '' as $$
declare v_q public.questions;
begin
  if p_to not in ('pending','approved','hidden','answered') then raise exception 'invalid_status'; end if;
  -- A manual send-back remains valid with automatic moderation off. Serialize
  -- it with the switch so no new pending row slips into a confirmed bulk approve.
  perform 1 from public.rooms where id=p_room_id for share;
  update public.questions set status=p_to, pinned=case when p_to='approved' then pinned else false end,
    answer_body=case when p_to='answered' then answer_body else null end,
    answered_at=case when p_to='answered' then answered_at else null end
    where id=p_question_id and room_id=p_room_id and status=any(p_from) and status <> 'hidden'
    returning * into v_q;
  if not found then raise exception 'question_not_moderatable' using errcode='P0002'; end if;
  return v_q;
end; $$;

revoke all on function public.set_question_status(uuid,uuid,text[],text) from public,anon,authenticated;
grant execute on function public.set_question_status(uuid,uuid,text[],text) to service_role;
