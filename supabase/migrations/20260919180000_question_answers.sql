alter table public.questions
  add column if not exists answer_body text,
  add column if not exists answered_at timestamptz;

comment on column public.questions.answer_body is
  'One editable plain-text host answer; null when no written answer exists.';
comment on column public.questions.answered_at is
  'When the current written answer was saved; null when answer_body is null.';

do $$
begin
  if not exists (
    select 1 from pg_catalog.pg_constraint
    where conrelid = 'public.questions'::regclass
      and conname = 'questions_answer_body_length'
  ) then
    alter table public.questions add constraint questions_answer_body_length check (
      (answer_body is null and answered_at is null)
      or (answer_body is not null and answered_at is not null and char_length(answer_body) between 1 and 1000)
    );
  end if;
end $$;

create or replace function public.save_question_answer(
  p_room_id uuid, p_question_id uuid, p_answer text
) returns public.questions language plpgsql security invoker set search_path = '' as $$
declare v_q public.questions; v_answer text := nullif(pg_catalog.btrim(p_answer), '');
begin
  if v_answer is not null and char_length(v_answer) > 1000 then
    raise exception 'answer_too_long' using errcode='22001';
  end if;
  -- An answer is a question write. The room lock gives every such write one
  -- order before the question row is changed.
  perform 1 from public.rooms where id=p_room_id for update;
  if not found then raise exception 'question_not_moderatable' using errcode='P0002'; end if;
  if v_answer is null then
    -- Clearing text does not undo the separate fact that the question was dealt
    -- with, including aloud. Mark unanswered is the explicit status control.
    update public.questions set answer_body=null,answered_at=null
      where id=p_question_id and room_id=p_room_id and status <> 'hidden'
      returning * into v_q;
  else
    update public.questions set answer_body=v_answer,answered_at=clock_timestamp(),
      status='answered',pinned=false
      where id=p_question_id and room_id=p_room_id and status <> 'hidden'
      returning * into v_q;
  end if;
  if not found then raise exception 'question_not_moderatable' using errcode='P0002'; end if;
  return v_q;
end; $$;

create or replace function public.question_feed(
  p_room_id uuid, p_participant_id uuid default null, p_moderator boolean default false,
  p_sort text default 'top', p_after jsonb default null, p_limit integer default 50
) returns jsonb language plpgsql stable security invoker set search_path = '' as $$
begin
  if p_sort='recent' then
    return (with ranked as (
      select q.*, 0 as bucket,0 as pin_order,0 as score,(extract(epoch from q.created_at at time zone 'UTC')) * -1 as time_order from public.questions q
      where q.room_id=p_room_id and q.status <> 'hidden'
        and (q.status in ('approved','answered') or (q.status='pending' and (p_moderator or q.participant_id=p_participant_id)))
    ), page as (
      select * from ranked where p_after is null or (time_order,id) > ((p_after->>'time')::numeric,(p_after->>'id')::uuid)
      order by time_order,id limit least(greatest(p_limit,1),250)+1
    ) select coalesce(jsonb_agg(jsonb_build_object(
      'id',id,'body',body,'answer_body',answer_body,'answered_at',answered_at,
      'status',status,'pinned',pinned,'vote_count',vote_count,'created_at',created_at,
      'display_name',(select display_name from public.participants p where p.id=page.participant_id),
      'mine',coalesce(participant_id=p_participant_id,false),
      'voted',exists(select 1 from public.votes v where v.question_id=page.id and v.participant_id=p_participant_id),
      'participant_id',case when p_moderator then participant_id else null end,
      'cursor',jsonb_build_object('bucket',bucket,'pin',pin_order,'score',score,'time',time_order::text,'id',id)
    ) order by time_order,id), '[]'::jsonb) from page);
  else
    return (with ranked as (
      select q.*, case q.status when 'pending' then 0 when 'approved' then 1 else 2 end as bucket,case when q.pinned then 0 else 1 end as pin_order,-q.vote_count as score,(extract(epoch from q.created_at at time zone 'UTC')) * (case when q.status='pending' then -1 else 1 end) as time_order from public.questions q
      where q.room_id=p_room_id and q.status <> 'hidden'
        and (q.status in ('approved','answered') or (q.status='pending' and (p_moderator or q.participant_id=p_participant_id)))
    ), page as (
      select * from ranked where p_after is null or (bucket,pin_order,score,time_order,id) > ((p_after->>'bucket')::integer,(p_after->>'pin')::integer,(p_after->>'score')::integer,(p_after->>'time')::numeric,(p_after->>'id')::uuid)
      order by bucket,pin_order,score,time_order,id limit least(greatest(p_limit,1),250)+1
    ) select coalesce(jsonb_agg(jsonb_build_object(
      'id',id,'body',body,'answer_body',answer_body,'answered_at',answered_at,
      'status',status,'pinned',pinned,'vote_count',vote_count,'created_at',created_at,
      'display_name',(select display_name from public.participants p where p.id=page.participant_id),
      'mine',coalesce(participant_id=p_participant_id,false),
      'voted',exists(select 1 from public.votes v where v.question_id=page.id and v.participant_id=p_participant_id),
      'participant_id',case when p_moderator then participant_id else null end,
      'cursor',jsonb_build_object('bucket',bucket,'pin',pin_order,'score',score,'time',time_order::text,'id',id)
    ) order by bucket,pin_order,score,time_order,id), '[]'::jsonb) from page);
  end if;
end; $$;

-- The close receipt is the close email's immutable Q&A snapshot, so it carries
-- the written answer that existed when the room closed.
create or replace function public.close_room(p_room_id uuid,p_recipient_hash text)
returns public.close_emails language plpgsql security invoker set search_path='' as $$
declare v_room public.rooms; v_mail public.close_emails; v_now timestamptz := clock_timestamp();
begin
  select * into v_room from public.rooms where id=p_room_id for update;
  if not found then raise exception 'room_not_found'; end if;
  if v_room.status='prepared' then raise exception 'room_not_open' using errcode='P0002'; end if;
  if v_room.status='open' then
    update public.rooms set status='closed',closed_at=v_now,purge_after=v_now+interval '30 days'
      where id=p_room_id returning * into v_room;
    update public.surveys set status='closed',closed_at=v_now where room_id=p_room_id and status='live';
  end if;
  select * into v_mail from public.close_emails where room_id=p_room_id and closed_at=v_room.closed_at;
  if found then return v_mail; end if;
  insert into public.close_emails(room_id,closed_at,recipient_hash,room_name,questions)
    select v_room.id,v_room.closed_at,p_recipient_hash,v_room.name,
      coalesce((select jsonb_agg(jsonb_build_object(
        'body',q.body,'answer_body',q.answer_body,'answered_at',q.answered_at,
        'display_name',p.display_name,'status',q.status,'vote_count',q.vote_count,
        'pinned',q.pinned,'created_at',q.created_at) order by q.created_at,q.id)
        from public.questions q left join public.participants p on p.id=q.participant_id
        where q.room_id=p_room_id and q.status in ('pending','approved','answered')),'[]'::jsonb)
    returning * into v_mail;
  return v_mail;
end; $$;

revoke all on function public.save_question_answer(uuid,uuid,text) from public,anon,authenticated;
revoke all on function public.question_feed(uuid,uuid,boolean,text,jsonb,integer) from public,anon,authenticated;
revoke all on function public.close_room(uuid,text) from public,anon,authenticated;
grant execute on function public.save_question_answer(uuid,uuid,text) to service_role;
grant execute on function public.question_feed(uuid,uuid,boolean,text,jsonb,integer) to service_role;
grant execute on function public.close_room(uuid,text) to service_role;
