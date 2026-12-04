-- K2: three-valued moderation and Jev usage accounting.
-- `moderation` is the source of truth. `moderated` remains a compatibility
-- projection for the deployed pre-K2 code and can be removed only after that
-- code can no longer run against this schema.

alter table public.rooms add column if not exists moderation text;
update public.rooms set moderation=case when moderated then 'manual' else 'none' end
  where moderation is null;
alter table public.rooms alter column moderation set not null;
alter table public.rooms alter column moderation set default 'none';
alter table public.rooms add column if not exists ai_question_allowance integer;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'rooms_moderation_check' and conrelid = 'public.rooms'::regclass) then
    alter table public.rooms add constraint rooms_moderation_check
      check (moderation in ('none','manual','ai'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'rooms_ai_allowance_check' and conrelid = 'public.rooms'::regclass) then
    alter table public.rooms add constraint rooms_ai_allowance_check
      check (moderation <> 'ai' or ai_question_allowance > 0);
  end if;
end $$;

alter table public.questions add column if not exists moderation_source text not null default 'person';
alter table public.questions add column if not exists ai_model text;
alter table public.questions add column if not exists ai_probability numeric;
alter table public.questions add column if not exists ai_decided_at timestamptz;
-- Internal reservation marker. It is never serialized. A failed provider call
-- releases this exact UTC bucket; ordinary moderation and deletion never do.
alter table public.questions add column if not exists ai_usage_day date;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'questions_moderation_source_check' and conrelid = 'public.questions'::regclass) then
    alter table public.questions add constraint questions_moderation_source_check
      check (moderation_source in ('person','ai'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'questions_ai_probability_check' and conrelid = 'public.questions'::regclass) then
    alter table public.questions add constraint questions_ai_probability_check
      check (ai_probability is null or ai_probability between 0 and 1);
  end if;
end $$;

create table if not exists public.ai_moderation_usage (
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  day date not null,
  count integer not null check (count >= 0),
  primary key (workspace_id,day)
);
alter table public.ai_moderation_usage enable row level security;
revoke all on public.ai_moderation_usage from public,anon,authenticated;
grant all on public.ai_moderation_usage to service_role;

drop function if exists public.open_room(uuid,text,text,integer,integer,boolean,uuid,boolean);
create or replace function public.open_room(
  p_workspace_id uuid,p_code text,p_name text,p_participant_cap integer,
  p_open_limit integer,p_moderated boolean,p_request_id uuid default null,
  p_branding boolean default false,p_moderation text default null,
  p_ai_allowance integer default null
) returns public.rooms language plpgsql security invoker set search_path='' as $$
declare v_room public.rooms; v_count integer; v_moderation text;
begin
  v_moderation := coalesce(p_moderation,case when p_moderated then 'manual' else 'none' end);
  if v_moderation not in ('none','manual','ai')
    or p_moderated is distinct from (v_moderation <> 'none') then raise exception 'invalid_moderation'; end if;
  if v_moderation='ai' and (p_ai_allowance is null or p_ai_allowance < 1) then raise exception 'invalid_limit'; end if;
  perform 1 from public.workspaces where id=p_workspace_id for update;
  if not found then raise exception 'workspace_not_found' using errcode='P0002'; end if;
  if p_request_id is not null then
    select * into v_room from public.rooms where workspace_id=p_workspace_id and request_id=p_request_id;
    if found then
      if v_room.name <> p_name or v_room.moderation <> v_moderation then raise exception 'request_conflict'; end if;
      return v_room;
    end if;
  end if;
  if p_open_limit is null or p_open_limit < 1 then raise exception 'invalid_limit'; end if;
  select count(*) into v_count from public.rooms where workspace_id=p_workspace_id and status='open';
  if v_count >= p_open_limit then raise exception 'room_limit_reached' using errcode='P0005'; end if;
  insert into public.rooms(workspace_id,code,name,participant_cap,moderated,moderation,
    ai_question_allowance,request_id,branding_enabled)
  values(p_workspace_id,p_code,p_name,p_participant_cap,v_moderation<>'none',v_moderation,
    case when v_moderation='ai' then p_ai_allowance else null end,p_request_id,coalesce(p_branding,false))
  returning * into v_room;
  return v_room;
end; $$;

drop function if exists public.prepare_room(uuid,text,text,boolean,timestamptz,uuid,integer,text);
create or replace function public.prepare_room(
  p_workspace_id uuid,p_code text,p_name text,p_moderated boolean,
  p_starts_at timestamptz default null,p_request_id uuid default null,
  p_prepared_limit integer default null,p_starts_tz text default null,
  p_moderation text default null,p_ai_allowance integer default null
) returns public.rooms language plpgsql security invoker set search_path='' as $$
declare v_room public.rooms; v_count integer; v_moderation text;
begin
  v_moderation := coalesce(p_moderation,case when p_moderated then 'manual' else 'none' end);
  if v_moderation not in ('none','manual','ai')
    or p_moderated is distinct from (v_moderation <> 'none') then raise exception 'invalid_moderation'; end if;
  if v_moderation='ai' and (p_ai_allowance is null or p_ai_allowance < 1) then raise exception 'invalid_limit'; end if;
  perform 1 from public.workspaces where id=p_workspace_id for update;
  if not found then raise exception 'workspace_not_found' using errcode='PT404'; end if;
  if p_request_id is not null then
    select * into v_room from public.rooms where workspace_id=p_workspace_id and request_id=p_request_id for update;
    if found then
      if v_room.name is distinct from p_name or v_room.moderation is distinct from v_moderation
        or v_room.starts_at is distinct from p_starts_at or v_room.starts_tz is distinct from p_starts_tz
      then raise exception 'request_conflict'; end if;
      return v_room;
    end if;
  end if;
  if p_prepared_limit is null or p_prepared_limit < 1 then raise exception 'invalid_limit'; end if;
  if p_starts_tz is not null and pg_catalog.char_length(p_starts_tz) not between 1 and 64 then raise exception 'invalid_starts_tz'; end if;
  select count(*) into v_count from public.rooms where workspace_id=p_workspace_id and status='prepared';
  if v_count >= p_prepared_limit then raise exception 'prepared_room_limit_reached' using errcode='P0005'; end if;
  insert into public.rooms(workspace_id,code,name,moderated,moderation,ai_question_allowance,
    status,opened_at,starts_at,starts_tz,request_id)
  values(p_workspace_id,p_code,p_name,v_moderation<>'none',v_moderation,
    case when v_moderation='ai' then p_ai_allowance else null end,
    'prepared',null,p_starts_at,p_starts_tz,p_request_id) returning * into v_room;
  return v_room;
end; $$;

drop function if exists public.set_room_moderation(uuid,boolean,text);
create or replace function public.set_room_moderation(
  p_room_id uuid,p_moderated boolean,p_pending_token text,
  p_moderation text default null,p_ai_allowance integer default null
) returns jsonb language plpgsql security invoker set search_path='' as $$
declare v_room public.rooms; v_state jsonb; v_moderation text;
begin
  v_moderation := coalesce(p_moderation,case when p_moderated then 'manual' else 'none' end);
  if v_moderation not in ('none','manual','ai')
    or p_moderated is distinct from (v_moderation <> 'none')
    or p_pending_token is null or p_pending_token !~ '^[0-9a-f]{32}$' then raise exception 'invalid_moderation_confirmation'; end if;
  if v_moderation='ai' and (p_ai_allowance is null or p_ai_allowance < 1) then raise exception 'invalid_limit'; end if;
  select * into v_room from public.rooms where id=p_room_id for update;
  if not found then raise exception 'room_not_found' using errcode='PT404'; end if;
  if v_room.moderation=v_moderation then return jsonb_build_object('applied',true); end if;
  if v_moderation='none' then
    perform q.id from public.questions q where q.room_id=p_room_id and q.status='pending' order by q.id for update;
    v_state := public.room_moderation_state(p_room_id);
    if (v_state->>'pendingToken') is distinct from p_pending_token then
      return jsonb_build_object('applied',false,'confirmation',v_state);
    end if;
    update public.questions set status='approved',moderation_source='person'
      where room_id=p_room_id and status='pending';
  end if;
  update public.rooms set moderation=v_moderation,moderated=(v_moderation<>'none'),
    ai_question_allowance=case when v_moderation='ai' then p_ai_allowance else null end
    where id=p_room_id;
  return jsonb_build_object('applied',true);
end; $$;

create or replace function public.room_moderation_state(p_room_id uuid)
returns jsonb language sql stable security invoker set search_path='' as $$
  select jsonb_build_object('moderated',r.moderated,'moderation',r.moderation,
    'pendingCount',count(q.id)::integer,
    'pendingToken',pg_catalog.md5(coalesce(pg_catalog.string_agg(q.id::text,',' order by q.id),'')))
  from public.rooms r left join public.questions q on q.room_id=r.id and q.status='pending'
  where r.id=p_room_id group by r.id,r.moderated,r.moderation;
$$;

drop function if exists public.duplicate_room(uuid,uuid,text,uuid,integer);
create or replace function public.duplicate_room(
  p_workspace_id uuid,p_source_room_id uuid,p_code text,p_request_id uuid,
  p_prepared_limit integer,p_ai_allowance integer default null
) returns public.rooms language plpgsql security invoker set search_path='' as $$
declare source public.rooms; target public.rooms; s public.surveys; copy_id uuid;
begin
  if p_request_id is null then raise exception 'invalid_request'; end if;
  if p_prepared_limit is null or p_prepared_limit < 1 then raise exception 'invalid_limit'; end if;
  perform 1 from public.workspaces where id=p_workspace_id for update;
  if not found then raise exception 'room_not_found' using errcode='PT404'; end if;
  select * into source from public.rooms where id=p_source_room_id and workspace_id=p_workspace_id for update;
  if not found then raise exception 'room_not_found' using errcode='PT404'; end if;
  if source.moderation='ai' and (p_ai_allowance is null or p_ai_allowance < 1) then raise exception 'invalid_limit'; end if;
  select * into target from public.rooms where workspace_id=p_workspace_id and request_id=p_request_id for update;
  if found then
    if target.duplicated_from is distinct from source.id then raise exception 'request_conflict'; end if;
    return target;
  end if;
  if (select count(*) from public.rooms where workspace_id=p_workspace_id and status='prepared') >= p_prepared_limit then
    raise exception 'prepared_room_limit_reached' using errcode='P0005';
  end if;
  insert into public.rooms(workspace_id,code,name,description,moderated,moderation,ai_question_allowance,
    status,opened_at,request_id,duplicated_from)
  values(p_workspace_id,p_code,source.name,source.description,source.moderation<>'none',source.moderation,
    case when source.moderation='ai' then p_ai_allowance else null end,'prepared',null,p_request_id,source.id)
  returning * into target;
  for s in select * from public.surveys where room_id=source.id order by position,id loop
    insert into public.surveys(room_id,kind,mode,question,results_public,rating_min_label,rating_max_label,position)
      values(target.id,s.kind,s.mode,s.question,s.results_public,s.rating_min_label,s.rating_max_label,s.position)
      returning id into copy_id;
    insert into public.survey_options(survey_id,label,score,position)
      select copy_id,label,score,position from public.survey_options where survey_id=s.id;
    update public.surveys set correct_option_id=(select fresh.id from public.survey_options original
      join public.survey_options fresh on fresh.survey_id=copy_id and fresh.position=original.position
      where original.id=s.correct_option_id) where id=copy_id;
  end loop;
  return target;
end; $$;

drop function if exists public.ask_question(uuid,uuid,text,uuid);
create or replace function public.ask_question(
  p_room_id uuid,p_participant_id uuid,p_body text,p_request_id uuid default null,
  p_ai_allowance integer default null
) returns public.questions language plpgsql security invoker set search_path='' as $$
declare v_q public.questions; v_room public.rooms; v_day date := (pg_catalog.now() at time zone 'UTC')::date; v_count integer;
begin
  perform public.lock_participant(p_room_id,p_participant_id);
  if p_request_id is not null then
    select * into v_q from public.questions where room_id=p_room_id and participant_id=p_participant_id and request_id=p_request_id;
    if found then
      if v_q.body <> p_body then raise exception 'request_conflict'; end if;
      return v_q;
    end if;
  end if;
  select * into v_room from public.rooms where id=p_room_id;
  if v_room.moderation='ai' then
    if p_ai_allowance is null or p_ai_allowance < 1 or p_ai_allowance is distinct from v_room.ai_question_allowance then
      raise exception 'invalid_limit';
    end if;
    insert into public.ai_moderation_usage(workspace_id,day,count) values(v_room.workspace_id,v_day,1)
      on conflict(workspace_id,day) do update set count=public.ai_moderation_usage.count+1
      where public.ai_moderation_usage.count < p_ai_allowance returning count into v_count;
  end if;
  insert into public.questions(room_id,participant_id,body,vote_count,status,request_id,moderation_source,ai_usage_day)
  values(p_room_id,p_participant_id,p_body,1,
    case when v_room.moderation='none' then 'approved' else 'pending' end,p_request_id,
    case when v_room.moderation='ai' and v_count is not null then 'ai' else 'person' end,
    case when v_room.moderation='ai' and v_count is not null then v_day else null end)
  returning * into v_q;
  insert into public.votes(question_id,participant_id) values(v_q.id,p_participant_id);
  return v_q;
end; $$;

create or replace function public.complete_ai_moderation(
  p_room_id uuid,p_question_id uuid,p_status text,p_model text default null,p_probability numeric default null
) returns public.questions language plpgsql security invoker set search_path='' as $$
declare v_q public.questions; v_mode text;
begin
  if p_status not in ('pending','approved','hidden') or p_probability is not null and (p_probability<0 or p_probability>1) then
    raise exception 'invalid_ai_verdict';
  end if;
  select moderation into v_mode from public.rooms where id=p_room_id for share;
  select * into v_q from public.questions where id=p_question_id and room_id=p_room_id for update;
  if not found or v_q.ai_usage_day is null then raise exception 'question_not_moderatable' using errcode='P0002'; end if;
  update public.questions set
    status=case when status='pending' and moderation_source='ai' and v_mode='ai' then p_status else status end,
    pinned=case when status='pending' and moderation_source='ai' and v_mode='ai' and p_status<>'approved' then false else pinned end,
    ai_model=nullif(p_model,''),ai_probability=p_probability,ai_decided_at=now()
    where id=p_question_id returning * into v_q;
  return v_q;
end; $$;

create or replace function public.release_ai_moderation(p_room_id uuid,p_question_id uuid)
returns public.questions language plpgsql security invoker set search_path='' as $$
declare v_q public.questions;
begin
  perform 1 from public.rooms where id=p_room_id for share;
  select * into v_q from public.questions where id=p_question_id and room_id=p_room_id for update;
  if not found then raise exception 'question_not_moderatable' using errcode='P0002'; end if;
  if v_q.ai_usage_day is not null and v_q.ai_decided_at is null then
    update public.ai_moderation_usage set count=greatest(count-1,0)
      where workspace_id=(select workspace_id from public.rooms where id=p_room_id) and day=v_q.ai_usage_day;
    update public.questions set moderation_source='person',ai_usage_day=null where id=p_question_id returning * into v_q;
  end if;
  return v_q;
end; $$;

create or replace function public.set_question_status(p_question_id uuid,p_room_id uuid,p_from text[],p_to text)
returns public.questions language plpgsql security invoker set search_path='' as $$
declare v_q public.questions;
begin
  if p_to not in ('pending','approved','hidden','answered') then raise exception 'invalid_status'; end if;
  perform 1 from public.rooms where id=p_room_id for share;
  update public.questions set status=p_to,pinned=case when p_to='approved' then pinned else false end,
    answer_body=case when p_to='answered' then answer_body else null end,
    answered_at=case when p_to='answered' then answered_at else null end,
    moderation_source='person'
    where id=p_question_id and room_id=p_room_id and status=any(p_from)
      and (status<>'hidden' or (status='hidden' and moderation_source='ai' and p_to='approved'))
    returning * into v_q;
  if not found then raise exception 'question_not_moderatable' using errcode='P0002'; end if;
  return v_q;
end; $$;

create or replace function public.question_feed(
  p_room_id uuid,p_participant_id uuid default null,p_moderator boolean default false,
  p_sort text default 'top',p_after jsonb default null,p_limit integer default 50,p_view text default null
) returns jsonb language plpgsql stable security invoker set search_path='' as $$
begin
  if p_view is not null and (p_view not in ('active','queue','answered','ai_rejected')
    or (p_view in ('queue','ai_rejected') and p_moderator is not true)) then raise exception 'invalid_question_view'; end if;
  if p_sort='recent' then
    return (with ranked as (
      select q.*,0 as bucket,0 as pin_order,0 as score,(extract(epoch from q.created_at at time zone 'UTC'))*-1 as time_order
      from public.questions q where q.room_id=p_room_id and (case p_view
        when 'answered' then q.status='answered'
        when 'queue' then q.status in ('approved','pending')
        when 'ai_rejected' then q.status='hidden' and q.moderation_source='ai'
        when 'active' then q.status='approved' or (q.participant_id=p_participant_id and (q.status='pending' or q.status='hidden' and q.moderation_source='ai'))
        else q.status in ('approved','answered') or (q.status='pending' and (p_moderator or q.participant_id=p_participant_id)) end)
    ), page as (
      select * from ranked where p_after is null or (time_order,id)>((p_after->>'time')::numeric,(p_after->>'id')::uuid)
      order by time_order,id limit least(greatest(p_limit,1),250)+1
    ) select coalesce(jsonb_agg(jsonb_build_object('id',id,'body',body,'answer_body',answer_body,'answered_at',answered_at,
      'status',status,'moderation_source',moderation_source,'pinned',pinned,'vote_count',vote_count,'created_at',created_at,
      'display_name',(select display_name from public.participants p where p.id=page.participant_id),
      'mine',coalesce(participant_id=p_participant_id,false),
      'voted',exists(select 1 from public.votes v where v.question_id=page.id and v.participant_id=p_participant_id),
      'participant_id',case when p_moderator then participant_id else null end,
      'cursor',jsonb_build_object('bucket',bucket,'pin',pin_order,'score',score,'time',time_order::text,'id',id)) order by time_order,id),'[]'::jsonb) from page);
  else
    return (with ranked as (
      select q.*,case when p_sort='faq' then case q.status when 'answered' then 0 when 'approved' then 1 else 2 end
        else case q.status when 'pending' then 0 when 'approved' then 1 else 2 end end as bucket,
        case when p_sort='faq' then 0 when q.pinned then 0 else 1 end as pin_order,-q.vote_count as score,
        (extract(epoch from q.created_at at time zone 'UTC'))*(case when q.status='pending' then -1 else 1 end) as time_order
      from public.questions q where q.room_id=p_room_id and (case p_view
        when 'answered' then q.status='answered'
        when 'queue' then q.status in ('approved','pending')
        when 'ai_rejected' then q.status='hidden' and q.moderation_source='ai'
        when 'active' then q.status='approved' or (q.participant_id=p_participant_id and (q.status='pending' or q.status='hidden' and q.moderation_source='ai'))
        else q.status in ('approved','answered') or (q.status='pending' and (p_moderator or q.participant_id=p_participant_id)) end)
    ), page as (
      select * from ranked where p_after is null or (bucket,pin_order,score,time_order,id)>
        ((p_after->>'bucket')::integer,(p_after->>'pin')::integer,(p_after->>'score')::integer,(p_after->>'time')::numeric,(p_after->>'id')::uuid)
      order by bucket,pin_order,score,time_order,id limit least(greatest(p_limit,1),250)+1
    ) select coalesce(jsonb_agg(jsonb_build_object('id',id,'body',body,'answer_body',answer_body,'answered_at',answered_at,
      'status',status,'moderation_source',moderation_source,'pinned',pinned,'vote_count',vote_count,'created_at',created_at,
      'display_name',(select display_name from public.participants p where p.id=page.participant_id),
      'mine',coalesce(participant_id=p_participant_id,false),
      'voted',exists(select 1 from public.votes v where v.question_id=page.id and v.participant_id=p_participant_id),
      'participant_id',case when p_moderator then participant_id else null end,
      'cursor',jsonb_build_object('bucket',bucket,'pin',pin_order,'score',score,'time',time_order::text,'id',id))
      order by bucket,pin_order,score,time_order,id),'[]'::jsonb) from page);
  end if;
end; $$;

revoke all on function public.open_room(uuid,text,text,integer,integer,boolean,uuid,boolean,text,integer) from public,anon,authenticated;
revoke all on function public.prepare_room(uuid,text,text,boolean,timestamptz,uuid,integer,text,text,integer) from public,anon,authenticated;
revoke all on function public.set_room_moderation(uuid,boolean,text,text,integer) from public,anon,authenticated;
revoke all on function public.duplicate_room(uuid,uuid,text,uuid,integer,integer) from public,anon,authenticated;
revoke all on function public.ask_question(uuid,uuid,text,uuid,integer) from public,anon,authenticated;
revoke all on function public.complete_ai_moderation(uuid,uuid,text,text,numeric) from public,anon,authenticated;
revoke all on function public.release_ai_moderation(uuid,uuid) from public,anon,authenticated;
revoke all on function public.room_moderation_state(uuid) from public,anon,authenticated;
revoke all on function public.set_question_status(uuid,uuid,text[],text) from public,anon,authenticated;
revoke all on function public.question_feed(uuid,uuid,boolean,text,jsonb,integer,text) from public,anon,authenticated;
grant execute on function public.open_room(uuid,text,text,integer,integer,boolean,uuid,boolean,text,integer) to service_role;
grant execute on function public.prepare_room(uuid,text,text,boolean,timestamptz,uuid,integer,text,text,integer) to service_role;
grant execute on function public.set_room_moderation(uuid,boolean,text,text,integer) to service_role;
grant execute on function public.duplicate_room(uuid,uuid,text,uuid,integer,integer) to service_role;
grant execute on function public.ask_question(uuid,uuid,text,uuid,integer) to service_role;
grant execute on function public.complete_ai_moderation(uuid,uuid,text,text,numeric) to service_role;
grant execute on function public.release_ai_moderation(uuid,uuid) to service_role;
grant execute on function public.room_moderation_state(uuid) to service_role;
grant execute on function public.set_question_status(uuid,uuid,text[],text) to service_role;
grant execute on function public.question_feed(uuid,uuid,boolean,text,jsonb,integer,text) to service_role;
