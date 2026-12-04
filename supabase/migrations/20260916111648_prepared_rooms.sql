-- Release 011, stage 1: prepared -> open <-> closed. Apply this file before
-- surveys_and_report; it deliberately has no dependency on survey tables.
-- RLS remains enabled with zero policies. The service key is not authorization:
-- resolve the room/workspace and require room:manage before calling these RPCs.

alter table public.rooms
  add column if not exists starts_at timestamptz,
  add column if not exists starts_tz text,
  add column if not exists created_at timestamptz;

-- Add without a default first: old rooms were created at opened_at, not at the
-- migration's execution time. A rerun must not overwrite creation timestamps.
update public.rooms set created_at=opened_at where created_at is null;
alter table public.rooms
  alter column created_at set default now(),
  alter column created_at set not null,
  alter column opened_at drop not null;

alter table public.rooms drop constraint if exists rooms_status_check;
alter table public.rooms add constraint rooms_status_check
  check (status in ('prepared','open','closed'));
alter table public.rooms drop constraint if exists rooms_opened_matches_status;
alter table public.rooms add constraint rooms_opened_matches_status
  check ((status='prepared') = (opened_at is null));

create index if not exists rooms_workspace_prepared_idx
  on public.rooms(workspace_id,starts_at asc nulls last,created_at desc,id desc)
  where status='prepared';

-- Starts is informational; the application validates/canonicalizes the zone
-- and converts wall time to an instant. Append starts_tz to the decided API.
-- The existing rooms_request_key is shared by both creation intents (A11).
create or replace function public.prepare_room(
  p_workspace_id uuid, p_code text, p_name text, p_moderated boolean,
  p_starts_at timestamptz, p_request_id uuid, p_prepared_limit integer,
  p_starts_tz text default null
) returns public.rooms language plpgsql security invoker set search_path = '' as $$
declare v_room public.rooms; v_count integer;
begin
  perform 1 from public.workspaces where id=p_workspace_id for update;
  if not found then raise exception 'workspace_not_found' using errcode='PT404'; end if;
  if p_request_id is not null then
    select * into v_room from public.rooms where workspace_id=p_workspace_id and request_id=p_request_id;
    if found then
      if v_room.name is distinct from p_name
        or v_room.moderated is distinct from p_moderated
        or v_room.starts_at is distinct from p_starts_at
        or v_room.starts_tz is distinct from p_starts_tz then
        raise exception 'request_conflict';
      end if;
      -- Opening/closing never invalidates a surviving creation request.
      return v_room;
    end if;
  end if;
  if p_prepared_limit is null or p_prepared_limit < 1 then raise exception 'invalid_limit'; end if;
  select count(*) into v_count from public.rooms where workspace_id=p_workspace_id and status='prepared';
  if v_count >= p_prepared_limit then raise exception 'prepared_room_limit_reached' using errcode='P0005'; end if;
  -- Keep opened_at's default now() for open_room; prepared must opt out.
  -- participant_cap retains its default until the first actual opening.
  insert into public.rooms(workspace_id,code,name,moderated,status,opened_at,starts_at,starts_tz,request_id)
    values(p_workspace_id,p_code,p_name,p_moderated,'prepared',null,p_starts_at,p_starts_tz,p_request_id)
    returning * into v_room;
  return v_room;
end; $$;

create or replace function public.open_prepared_room(
  p_room_id uuid, p_participant_cap integer, p_open_limit integer
) returns public.rooms language plpgsql security invoker set search_path = '' as $$
declare v_room public.rooms; v_workspace uuid; v_count integer;
begin
  select workspace_id into v_workspace from public.rooms where id=p_room_id;
  if not found then raise exception 'room_not_found' using errcode='PT404'; end if;
  -- Same lock as open_room/reopen_room, before locking the room itself.
  perform 1 from public.workspaces where id=v_workspace for update;
  if not found then raise exception 'room_not_found' using errcode='PT404'; end if;
  select * into v_room from public.rooms where id=p_room_id for update;
  if not found then raise exception 'room_not_found' using errcode='PT404'; end if;
  if v_room.status='open' then return v_room; end if;
  if v_room.status <> 'prepared' then raise exception 'room_not_prepared' using errcode='P0002'; end if;
  if p_open_limit is null or p_open_limit < 1 then raise exception 'invalid_limit'; end if;
  select count(*) into v_count from public.rooms where workspace_id=v_workspace and status='open';
  if v_count >= p_open_limit then raise exception 'room_limit_reached' using errcode='P0005'; end if;
  update public.rooms set status='open',opened_at=now(),participant_cap=p_participant_cap
    where id=p_room_id returning * into v_room;
  return v_room;
end; $$;

create or replace function public.update_prepared_room(
  p_room_id uuid, p_name text, p_moderated boolean, p_starts_at timestamptz,
  p_starts_tz text default null
) returns public.rooms language plpgsql security invoker set search_path = '' as $$
declare v_room public.rooms;
begin
  select * into v_room from public.rooms where id=p_room_id for update;
  if not found then raise exception 'room_not_found' using errcode='PT404'; end if;
  if v_room.status <> 'prepared' then raise exception 'room_not_prepared' using errcode='P0002'; end if;
  update public.rooms set name=p_name,moderated=p_moderated,starts_at=p_starts_at,starts_tz=p_starts_tz
    where id=p_room_id returning * into v_room;
  return v_room;
end; $$;

create or replace function public.delete_prepared_room(p_room_id uuid)
returns void language plpgsql security invoker set search_path = '' as $$
declare v_room public.rooms;
begin
  select * into v_room from public.rooms where id=p_room_id for update;
  if not found then raise exception 'room_not_found' using errcode='PT404'; end if;
  if v_room.status <> 'prepared' then raise exception 'room_not_prepared' using errcode='P0002'; end if;
  delete from public.rooms where id=p_room_id;
end; $$;

-- Unchanged composite return type: CREATE OR REPLACE is valid; no widened
-- RETURNS TABLE signature is introduced. Preserve closed-room receipt replay.
create or replace function public.close_room(p_room_id uuid, p_recipient_hash text)
returns public.close_emails language plpgsql security invoker set search_path = '' as $$
declare v_room public.rooms; v_mail public.close_emails; v_now timestamptz := clock_timestamp();
begin
  select * into v_room from public.rooms where id=p_room_id for update;
  if not found then raise exception 'room_not_found'; end if;
  if v_room.status='prepared' then raise exception 'room_not_open' using errcode='P0002'; end if;
  if v_room.status='open' then
    update public.rooms set status='closed',closed_at=v_now,purge_after=v_now+interval '30 days'
      where id=p_room_id returning * into v_room;
  end if;
  select * into v_mail from public.close_emails where room_id=p_room_id and closed_at=v_room.closed_at;
  if found then return v_mail; end if;
  insert into public.close_emails(room_id,closed_at,recipient_hash,room_name,questions)
    select v_room.id,v_room.closed_at,p_recipient_hash,v_room.name,
      coalesce((select jsonb_agg(jsonb_build_object(
        'body',q.body,'display_name',p.display_name,'status',q.status,'vote_count',q.vote_count,
        'pinned',q.pinned,'created_at',q.created_at) order by q.created_at,q.id)
        from public.questions q left join public.participants p on p.id=q.participant_id
        where q.room_id=p_room_id and q.status in ('pending','approved','answered')), '[]'::jsonb)
    returning * into v_mail;
  return v_mail;
end; $$;

-- This still returns jsonb, so extending its allowlist does not widen the SQL
-- return type. A prepared link reveals no participation or host-only fields.
create or replace function public.public_room_snapshot(
  p_code text, p_token_hash text default null, p_sort text default 'top', p_after jsonb default null, p_limit integer default 50
) returns jsonb language plpgsql stable security invoker set search_path = '' as $$
declare r public.rooms; p public.participants; s record; banned boolean; waiting integer;
begin
  select * into r from public.rooms where code=upper(p_code);
  if not found then return null; end if;
  if r.status='prepared' then
    return jsonb_build_object(
      'room',jsonb_build_object('code',r.code,'name',r.name,'status',r.status,'cap',r.participant_cap,
        'moderated',r.moderated,'opened_at',r.opened_at,'closed_at',r.closed_at,
        'starts_at',r.starts_at,'starts_tz',r.starts_tz,'here',0,'questionCount',0),
      'questions','[]'::jsonb,'visitorName',null,'banned',false,'waitingOnModeration',0
    );
  end if;
  select * into p from public.participants where room_id=r.id and token_hash=p_token_hash;
  select exists(select 1 from public.participant_bans where workspace_id=r.workspace_id and token_hash=p_token_hash) into banned;
  select * into s from public.room_stats where room_id=r.id;
  select count(*) into waiting from public.questions where room_id=r.id and participant_id=p.id and status='pending';
  return jsonb_build_object(
    'room',jsonb_build_object('code',r.code,'name',r.name,'status',r.status,'cap',r.participant_cap,
      'moderated',r.moderated,'opened_at',r.opened_at,'closed_at',r.closed_at,
      'starts_at',r.starts_at,'starts_tz',r.starts_tz,
      'here',case when banned then 0 else coalesce(s.here_now,0) end,
      'questionCount',case when banned then 0 else coalesce(s.question_count,0) end),
    'questions',case when banned then '[]'::jsonb else public.question_feed(r.id,p.id,false,p_sort,p_after,p_limit) end,
    'visitorName',p.display_name,'banned',banned,'waitingOnModeration',case when banned then 0 else waiting end
  );
end; $$;

revoke all on function public.prepare_room(uuid,text,text,boolean,timestamptz,uuid,integer,text) from public,anon,authenticated;
revoke all on function public.open_prepared_room(uuid,integer,integer) from public,anon,authenticated;
revoke all on function public.update_prepared_room(uuid,text,boolean,timestamptz,text) from public,anon,authenticated;
revoke all on function public.delete_prepared_room(uuid) from public,anon,authenticated;
revoke all on function public.close_room(uuid,text) from public,anon,authenticated;
revoke all on function public.public_room_snapshot(text,text,text,jsonb,integer) from public,anon,authenticated;
grant execute on function public.prepare_room(uuid,text,text,boolean,timestamptz,uuid,integer,text) to service_role;
grant execute on function public.open_prepared_room(uuid,integer,integer) to service_role;
grant execute on function public.update_prepared_room(uuid,text,boolean,timestamptz,text) to service_role;
grant execute on function public.delete_prepared_room(uuid) to service_role;
grant execute on function public.close_room(uuid,text) to service_role;
grant execute on function public.public_room_snapshot(text,text,text,jsonb,integer) to service_role;
