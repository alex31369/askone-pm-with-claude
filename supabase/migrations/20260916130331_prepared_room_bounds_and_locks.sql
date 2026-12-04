-- Release 011 round 6. The first three migrations are applied and immutable.
-- Bound schedule metadata in every write path, including direct table writes.
-- 64 characters leaves headroom for IANA zone names while bounding snapshot
-- payloads. Canonical zone validation belongs to the application; SQL does not
-- tie accepted names to the database's installed timezone catalogue.
-- NULL remains valid for an undated room: rooms_starts_pair_check already
-- requires the start instant and zone to be absent or present together.
do $$ begin
  if not exists(select 1 from pg_catalog.pg_constraint
    where conrelid='public.rooms'::regclass and conname='rooms_starts_tz_check') then
    alter table public.rooms add constraint rooms_starts_tz_check
      check (starts_tz is null or pg_catalog.char_length(starts_tz) between 1 and 64);
  end if;
end; $$;
-- Existing invalid values fail validation; never truncate or discard schedules.
alter table public.rooms validate constraint rooms_starts_tz_check;

create or replace function public.prepare_room(
  p_workspace_id uuid, p_code text, p_name text, p_moderated boolean,
  p_starts_at timestamptz default null, p_request_id uuid default null,
  p_prepared_limit integer default null, p_starts_tz text default null
) returns public.rooms language plpgsql security invoker set search_path = '' as $$
declare v_room public.rooms; v_count integer;
begin
  perform 1 from public.workspaces where id=p_workspace_id for update;
  if not found then raise exception 'workspace_not_found' using errcode='PT404'; end if;
  if p_request_id is not null then
    -- Editors lock only the room. Lock this surviving request after its workspace
    -- so replay compares the committed edit and retains it until this call ends.
    select * into v_room from public.rooms
      where workspace_id=p_workspace_id and request_id=p_request_id for update;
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
  if p_starts_tz is not null and pg_catalog.char_length(p_starts_tz) not between 1 and 64 then
    raise exception 'invalid_starts_tz';
  end if;
  select count(*) into v_count from public.rooms where workspace_id=p_workspace_id and status='prepared';
  if v_count >= p_prepared_limit then raise exception 'prepared_room_limit_reached' using errcode='P0005'; end if;
  -- Keep opened_at's default now() for open_room; prepared must opt out.
  -- participant_cap retains its default until the first actual opening.
  insert into public.rooms(workspace_id,code,name,moderated,status,opened_at,starts_at,starts_tz,request_id)
    values(p_workspace_id,p_code,p_name,p_moderated,'prepared',null,p_starts_at,p_starts_tz,p_request_id)
    returning * into v_room;
  return v_room;
end; $$;

create or replace function public.update_prepared_room(
  p_room_id uuid, p_name text, p_moderated boolean, p_starts_at timestamptz default null,
  p_starts_tz text default null
) returns public.rooms language plpgsql security invoker set search_path = '' as $$
declare v_room public.rooms;
begin
  -- Editing changes neither ownership nor lifecycle/quota, so it needs only the
  -- room lock. Prepare's replay now takes the same lock before reading its fields.
  select * into v_room from public.rooms where id=p_room_id for update;
  if not found then raise exception 'room_not_found' using errcode='PT404'; end if;
  if v_room.status <> 'prepared' then raise exception 'room_not_prepared' using errcode='P0002'; end if;
  if p_starts_tz is not null and pg_catalog.char_length(p_starts_tz) not between 1 and 64 then
    raise exception 'invalid_starts_tz';
  end if;
  update public.rooms set name=p_name,moderated=p_moderated,starts_at=p_starts_at,starts_tz=p_starts_tz
    where id=p_room_id returning * into v_room;
  return v_room;
end; $$;

create or replace function public.delete_prepared_room(p_room_id uuid)
returns void language plpgsql security invoker set search_path = '' as $$
declare v_room public.rooms; v_workspace uuid;
begin
  select workspace_id into v_workspace from public.rooms where id=p_room_id;
  if not found then raise exception 'room_not_found' using errcode='PT404'; end if;
  -- Deletion frees both quota and request identity. Serialize with preparation
  -- and opening in their workspace-then-room order, then recheck after waiting.
  perform 1 from public.workspaces where id=v_workspace for update;
  if not found then raise exception 'room_not_found' using errcode='PT404'; end if;
  select * into v_room from public.rooms where id=p_room_id and workspace_id=v_workspace for update;
  if not found then raise exception 'room_not_found' using errcode='PT404'; end if;
  if v_room.status <> 'prepared' then raise exception 'room_not_prepared' using errcode='P0002'; end if;
  delete from public.rooms where id=p_room_id;
end; $$;

revoke all on function public.prepare_room(uuid,text,text,boolean,timestamptz,uuid,integer,text) from public,anon,authenticated;
revoke all on function public.update_prepared_room(uuid,text,boolean,timestamptz,text) from public,anon,authenticated;
revoke all on function public.delete_prepared_room(uuid) from public,anon,authenticated;
grant execute on function public.prepare_room(uuid,text,text,boolean,timestamptz,uuid,integer,text) to service_role;
grant execute on function public.update_prepared_room(uuid,text,boolean,timestamptz,text) to service_role;
grant execute on function public.delete_prepared_room(uuid) to service_role;
