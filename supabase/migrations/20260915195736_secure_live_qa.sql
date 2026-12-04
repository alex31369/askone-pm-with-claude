-- Review fixes and live Q&A. All writes remain server-only. No public policies.
-- Lock order: workspace/token advisory lock, room, participant, question.
-- Different voters share the room's status lock; admission still locks it exclusively.

alter table public.rooms add column if not exists request_id uuid;
create unique index if not exists rooms_request_key on public.rooms(workspace_id, request_id)
  where request_id is not null;
alter table public.questions add column if not exists request_id uuid;
create unique index if not exists questions_request_key on public.questions(room_id, participant_id, request_id)
  where request_id is not null;

create table if not exists public.action_limits (
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  actor_hash text not null check (actor_hash ~ '^[0-9a-f]{64}$'),
  surface text not null,
  window_start timestamptz not null default now(),
  hits integer not null default 1 check (hits > 0),
  primary key (workspace_id, actor_hash, surface)
);
alter table public.action_limits enable row level security;

create or replace function public.consume_action_limit(
  p_workspace_id uuid, p_actor_hash text, p_surface text, p_limit integer
) returns integer language plpgsql security invoker set search_path = '' as $$
declare v_row public.action_limits; v_now timestamptz := clock_timestamp();
begin
  if p_limit < 1 or p_limit > 600 or char_length(p_surface) > 40 then
    raise exception 'invalid_limit';
  end if;
  insert into public.action_limits(workspace_id, actor_hash, surface, window_start)
    values(p_workspace_id, p_actor_hash, p_surface, v_now)
    on conflict do nothing;
  if found then return 0; end if;
  select * into v_row from public.action_limits
    where workspace_id=p_workspace_id and actor_hash=p_actor_hash and surface=p_surface for update;
  if v_row.window_start + interval '60 seconds' <= v_now then
    update public.action_limits set window_start=v_now, hits=1
      where workspace_id=p_workspace_id and actor_hash=p_actor_hash and surface=p_surface;
    return 0;
  end if;
  if v_row.hits >= p_limit then
    return greatest(1, ceil(extract(epoch from v_row.window_start + interval '60 seconds' - v_now))::integer);
  end if;
  update public.action_limits set hits=hits+1
    where workspace_id=p_workspace_id and actor_hash=p_actor_hash and surface=p_surface;
  return 0;
end; $$;

create or replace function public.lock_participant(p_room_id uuid, p_participant_id uuid)
returns public.participants language plpgsql security invoker set search_path = '' as $$
declare v_p public.participants; v_workspace uuid;
begin
  select p.* into v_p from public.participants p where p.id=p_participant_id and p.room_id=p_room_id;
  select r.workspace_id into v_workspace from public.rooms r where r.id=p_room_id;
  if v_p.id is null or v_workspace is null then
    raise exception 'question_not_in_room' using errcode='P0002';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(v_workspace::text || ':' || v_p.token_hash, 0));
  perform 1 from public.rooms where id=p_room_id and status='open' for share;
  if not found then raise exception 'room_not_open' using errcode='P0002'; end if;
  if exists(select 1 from public.participant_bans where workspace_id=v_workspace and token_hash=v_p.token_hash) then
    raise exception 'participant_banned' using errcode='P0004';
  end if;
  return v_p;
end; $$;

create or replace function public.join_room(p_room_id uuid, p_token_hash text)
returns public.participants language plpgsql security invoker set search_path = '' as $$
declare v_p public.participants; v_workspace uuid; v_cap integer; v_count integer;
begin
  select workspace_id into v_workspace from public.rooms where id=p_room_id;
  if v_workspace is null then raise exception 'room_not_open' using errcode='P0002'; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(v_workspace::text || ':' || p_token_hash, 0));
  if exists(select 1 from public.participant_bans where workspace_id=v_workspace and token_hash=p_token_hash) then
    raise exception 'participant_banned' using errcode='P0004';
  end if;
  select * into v_p from public.participants where room_id=p_room_id and token_hash=p_token_hash;
  if found then
    perform 1 from public.rooms where id=p_room_id and status='open' for share;
    if not found then raise exception 'room_not_open' using errcode='P0002'; end if;
    update public.participants set last_seen_at=now() where id=v_p.id returning * into v_p;
    return v_p;
  end if;
  select participant_cap into v_cap from public.rooms where id=p_room_id and status='open' for update;
  if v_cap is null then raise exception 'room_not_open' using errcode='P0002'; end if;
  -- Same-token calls are serialized before the first lookup; distinct newcomers
  -- serialize only their count-and-insert operation on this room.
  select count(*) into v_count from public.participants where room_id=p_room_id;
  if v_count >= v_cap then raise exception 'room_full' using errcode='P0003'; end if;
  insert into public.participants(room_id,token_hash) values(p_room_id,p_token_hash) returning * into v_p;
  return v_p;
end; $$;

drop function if exists public.open_room(uuid,text,text,integer,integer,boolean);
create or replace function public.open_room(
  p_workspace_id uuid, p_code text, p_name text, p_participant_cap integer,
  p_open_limit integer, p_moderated boolean, p_request_id uuid default null
) returns public.rooms language plpgsql security invoker set search_path = '' as $$
declare v_room public.rooms; v_count integer;
begin
  perform 1 from public.workspaces where id=p_workspace_id for update;
  if not found then raise exception 'workspace_not_found' using errcode='P0002'; end if;
  if p_request_id is not null then
    select * into v_room from public.rooms where workspace_id=p_workspace_id and request_id=p_request_id;
    if found then
      if v_room.name <> p_name or v_room.moderated <> p_moderated then raise exception 'request_conflict'; end if;
      return v_room;
    end if;
  end if;
  select count(*) into v_count from public.rooms where workspace_id=p_workspace_id and status='open';
  if v_count >= p_open_limit then raise exception 'room_limit_reached' using errcode='P0005'; end if;
  insert into public.rooms(workspace_id,code,name,participant_cap,moderated,request_id)
    values(p_workspace_id,p_code,p_name,p_participant_cap,p_moderated,p_request_id) returning * into v_room;
  return v_room;
end; $$;

drop function if exists public.ask_question(uuid,uuid,text);
create or replace function public.ask_question(
  p_room_id uuid, p_participant_id uuid, p_body text, p_request_id uuid default null
) returns public.questions language plpgsql security invoker set search_path = '' as $$
declare v_q public.questions; v_moderated boolean;
begin
  perform public.lock_participant(p_room_id,p_participant_id);
  if p_request_id is not null then
    select * into v_q from public.questions
      where room_id=p_room_id and participant_id=p_participant_id and request_id=p_request_id;
    if found then
      if v_q.body <> p_body then raise exception 'request_conflict'; end if;
      return v_q;
    end if;
  end if;
  select moderated into v_moderated from public.rooms where id=p_room_id;
  insert into public.questions(room_id,participant_id,body,vote_count,status,request_id)
    values(p_room_id,p_participant_id,p_body,1,case when v_moderated then 'pending' else 'approved' end,p_request_id)
    returning * into v_q;
  insert into public.votes(question_id,participant_id) values(v_q.id,p_participant_id);
  return v_q;
end; $$;

create or replace function public.set_vote(p_question_id uuid,p_participant_id uuid,p_voted boolean)
returns table(votes integer,voted boolean) language plpgsql security invoker set search_path = '' as $$
declare v_room uuid; v_q public.questions; v_changed integer;
begin
  if p_voted is null then raise exception 'invalid_vote'; end if;
  select room_id into v_room from public.questions where id=p_question_id;
  perform public.lock_participant(v_room,p_participant_id);
  select * into v_q from public.questions
    where id=p_question_id and (status='approved' or (status='pending' and participant_id=p_participant_id)) for update;
  if not found then raise exception 'question_not_in_room' using errcode='P0002'; end if;
  if p_voted then
    insert into public.votes(question_id,participant_id) values(p_question_id,p_participant_id) on conflict do nothing;
    get diagnostics v_changed = row_count;
  else
    delete from public.votes where question_id=p_question_id and participant_id=p_participant_id;
    get diagnostics v_changed = row_count;
    v_changed := -v_changed;
  end if;
  update public.questions set vote_count=vote_count+v_changed where id=p_question_id returning * into v_q;
  return query select v_q.vote_count,p_voted;
end; $$;

-- Retained service-only compatibility functions obey the same admission rules.
create or replace function public.toggle_vote(p_question_id uuid,p_participant_id uuid)
returns table(votes integer,voted boolean) language plpgsql security invoker set search_path = '' as $$
declare v_room uuid; v_current boolean;
begin
  select room_id into v_room from public.questions where id=p_question_id;
  perform public.lock_participant(v_room,p_participant_id);
  select exists(select 1 from public.votes where question_id=p_question_id and participant_id=p_participant_id) into v_current;
  return query select * from public.set_vote(p_question_id,p_participant_id,not v_current);
end; $$;
create or replace function public.cast_vote(p_question_id uuid,p_participant_id uuid)
returns integer language plpgsql security invoker set search_path = '' as $$
declare v_count integer;
begin
  select v.votes into v_count from public.set_vote(p_question_id,p_participant_id,true) v;
  return v_count;
end; $$;

create or replace function public.set_participant_name(p_room_id uuid,p_participant_id uuid,p_name text)
returns void language plpgsql security invoker set search_path = '' as $$
begin
  perform public.lock_participant(p_room_id,p_participant_id);
  update public.participants set display_name=nullif(btrim(p_name),'') where id=p_participant_id and room_id=p_room_id;
end; $$;

drop function if exists public.ban_participant(uuid,text);
create or replace function public.ban_participant(p_room_id uuid,p_participant_id uuid,p_banned_by text)
returns integer language plpgsql security invoker set search_path = '' as $$
declare v_workspace uuid; v_token text; v_count integer;
begin
  select r.workspace_id,p.token_hash into v_workspace,v_token
    from public.participants p join public.rooms r on r.id=p.room_id
    where p.id=p_participant_id and p.room_id=p_room_id;
  if v_workspace is null then raise exception 'participant_not_found' using errcode='P0002'; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(v_workspace::text || ':' || v_token,0));
  insert into public.participant_bans(workspace_id,token_hash,banned_by)
    values(v_workspace,v_token,p_banned_by) on conflict do nothing;
  update public.questions q set status='hidden', pinned=false
    where q.status <> 'hidden' and q.participant_id in (
      select p.id from public.participants p join public.rooms r on r.id=p.room_id
      where r.workspace_id=v_workspace and p.token_hash=v_token
    );
  get diagnostics v_count = row_count;
  return v_count;
end; $$;

create or replace function public.set_question_status(p_question_id uuid,p_room_id uuid,p_from text[],p_to text)
returns public.questions language plpgsql security invoker set search_path = '' as $$
declare v_q public.questions;
begin
  if p_to not in ('pending','approved','hidden','answered') then raise exception 'invalid_status'; end if;
  update public.questions set status=p_to, pinned=case when p_to='approved' then pinned else false end
    where id=p_question_id and room_id=p_room_id and status=any(p_from) and status <> 'hidden'
    returning * into v_q;
  if not found then raise exception 'question_not_moderatable' using errcode='P0002'; end if;
  return v_q;
end; $$;
create or replace function public.set_question_pinned(p_room_id uuid,p_question_id uuid,p_pinned boolean)
returns public.questions language plpgsql security invoker set search_path = '' as $$
declare v_q public.questions;
begin
  update public.questions set pinned=p_pinned
    where id=p_question_id and room_id=p_room_id and status='approved' returning * into v_q;
  if not found then raise exception 'question_not_moderatable' using errcode='P0002'; end if;
  return v_q;
end; $$;

-- Keyset pagination: pending first (only one's own on the public surface), then
-- approved, then answered. Recent uses chronological order. The caller's visitor
-- and moderator mode are resolved on the server, never taken from query parameters.
create or replace function public.question_feed(
  p_room_id uuid, p_participant_id uuid default null, p_moderator boolean default false,
  p_sort text default 'top', p_after jsonb default null, p_limit integer default 50
) returns jsonb language sql stable security invoker set search_path = '' as $$
  with ranked as (
    select q.*, p.display_name,
      exists(select 1 from public.votes v where v.question_id=q.id and v.participant_id=p_participant_id) as voted,
      case when p_sort='recent' then 0 when q.status='pending' then 0 when q.status='answered' then 2 else 1 end as bucket,
      case when p_sort <> 'recent' and q.pinned then 0 else 1 end as pin_order,
      case when p_sort='recent' then 0 else -q.vote_count end as score,
      extract(epoch from q.created_at) * case when p_sort='recent' or q.status='pending' then -1 else 1 end as time_order
    from public.questions q left join public.participants p on p.id=q.participant_id
    where q.room_id=p_room_id and (
      q.status in ('approved','answered') or
      (q.status='pending' and (p_moderator or q.participant_id=p_participant_id))
    )
  ), page as (
    select * from ranked where p_after is null or
      (bucket,pin_order,score,time_order,id) >
      ((p_after->>'bucket')::integer,(p_after->>'pin')::integer,(p_after->>'score')::integer,
       (p_after->>'time')::numeric,(p_after->>'id')::uuid)
    order by bucket,pin_order,score,time_order,id limit least(greatest(p_limit,1),250)+1
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'id',id,'body',body,'status',status,'pinned',pinned,'vote_count',vote_count,'created_at',created_at,
    'display_name',display_name,'mine',coalesce(participant_id=p_participant_id,false),'voted',voted,
    'participant_id',case when p_moderator then participant_id else null end,
    'cursor',jsonb_build_object('bucket',bucket,'pin',pin_order,'score',score,'time',time_order::text,'id',id)
  ) order by bucket,pin_order,score,time_order,id),'[]'::jsonb) from page;
$$;

revoke all on function public.consume_action_limit(uuid,text,text,integer) from public;
revoke all on function public.lock_participant(uuid,uuid) from public;
revoke all on function public.open_room(uuid,text,text,integer,integer,boolean,uuid) from public;
revoke all on function public.ask_question(uuid,uuid,text,uuid) from public;
revoke all on function public.set_vote(uuid,uuid,boolean) from public;
revoke all on function public.set_participant_name(uuid,uuid,text) from public;
revoke all on function public.ban_participant(uuid,uuid,text) from public;
revoke all on function public.set_question_pinned(uuid,uuid,boolean) from public;
revoke all on function public.question_feed(uuid,uuid,boolean,text,jsonb,integer) from public;
grant execute on function public.consume_action_limit(uuid,text,text,integer) to service_role;
grant execute on function public.lock_participant(uuid,uuid) to service_role;
grant execute on function public.open_room(uuid,text,text,integer,integer,boolean,uuid) to service_role;
grant execute on function public.ask_question(uuid,uuid,text,uuid) to service_role;
grant execute on function public.set_vote(uuid,uuid,boolean) to service_role;
grant execute on function public.set_participant_name(uuid,uuid,text) to service_role;
grant execute on function public.ban_participant(uuid,uuid,text) to service_role;
grant execute on function public.set_question_pinned(uuid,uuid,boolean) to service_role;
grant execute on function public.question_feed(uuid,uuid,boolean,text,jsonb,integer) to service_role;
grant all on public.action_limits to service_role;
