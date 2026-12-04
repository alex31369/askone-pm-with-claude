-- A host's written text is now a comment on the question, independent of
-- whether the host has marked that question answered. Saving or clearing the
-- comment therefore leaves status, pin and position alone by default, while
-- the explicit one-step "Save and mark answered" path still changes both in
-- one transaction. Pending questions may retain a comment after Send back but
-- cannot be edited until approved again; hidden and foreign questions keep the
-- existing indistinguishable refusal.
--
-- `save_question_answer` keeps its database/API name for compatibility. Drop
-- the old exact signature before adding the defaulted trailing flag: retaining
-- both overloads would make three-argument PostgREST calls ambiguous.
comment on column public.questions.answer_body is
  'One editable plain-text host comment; null when no comment exists.';
comment on column public.questions.answered_at is
  'When the current host comment was saved; null when answer_body is null.';

drop function if exists public.save_question_answer(uuid,uuid,text);
create or replace function public.save_question_answer(
  p_room_id uuid,p_question_id uuid,p_answer text,p_mark_answered boolean default false
) returns public.questions language plpgsql security invoker set search_path='' as $$
declare v_q public.questions; v_answer text := nullif(pg_catalog.btrim(p_answer),'');
begin
  if v_answer is not null and char_length(v_answer)>1000 then
    raise exception 'answer_too_long' using errcode='22001';
  end if;
  -- A comment is a question write. The room lock gives every such write one
  -- order before the question row is changed.
  perform 1 from public.rooms where id=p_room_id for update;
  if not found then raise exception 'question_not_moderatable' using errcode='P0002'; end if;
  select * into v_q from public.questions
    where id=p_question_id and room_id=p_room_id for update;
  if not found or v_q.status='hidden' then
    raise exception 'question_not_moderatable' using errcode='P0002';
  end if;
  if v_q.status='pending' then
    raise exception 'question_not_commentable' using errcode='P0002';
  end if;
  update public.questions set
    answer_body=v_answer,
    answered_at=case when v_answer is null then null else clock_timestamp() end,
    status=case when p_mark_answered then 'answered' else status end,
    pinned=case when p_mark_answered then false else pinned end
    where id=p_question_id returning * into v_q;
  return v_q;
end; $$;

-- Status is an independent moderator decision. Keep the latest AI-recovery
-- exception and room lock exactly as they stand, and leave comment fields
-- untouched for every transition, including Mark unanswered and Send back.
create or replace function public.set_question_status(p_question_id uuid,p_room_id uuid,p_from text[],p_to text)
returns public.questions language plpgsql security invoker set search_path='' as $$
declare v_q public.questions;
begin
  if p_to not in ('pending','approved','hidden','answered') then raise exception 'invalid_status'; end if;
  perform 1 from public.rooms where id=p_room_id for share;
  update public.questions set status=p_to,pinned=case when p_to='approved' then pinned else false end,
    moderation_source='person'
    where id=p_question_id and room_id=p_room_id and status=any(p_from)
      and (status<>'hidden' or (status='hidden' and moderation_source='ai' and p_to='approved'))
    returning * into v_q;
  if not found then raise exception 'question_not_moderatable' using errcode='P0002'; end if;
  return v_q;
end; $$;

revoke all on function public.save_question_answer(uuid,uuid,text,boolean) from public,anon,authenticated;
revoke all on function public.set_question_status(uuid,uuid,text[],text) from public,anon,authenticated;
grant execute on function public.save_question_answer(uuid,uuid,text,boolean) to service_role;
grant execute on function public.set_question_status(uuid,uuid,text[],text) to service_role;
