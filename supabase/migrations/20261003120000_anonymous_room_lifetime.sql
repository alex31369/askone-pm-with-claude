-- L4 (prototype on development): an anonymous room can be prepared ahead.
-- Owner, 2026-10-02: a room has 48 hours to be started, meaning to receive its
-- first question, and then runs 6 hours from that question; a room nobody asks
-- in closes at 48 hours. It is deleted 7 days after it closes. The longest
-- stay is a first question just inside 48 hours: 54 h + 7 d + one 15-minute
-- expiry run = 9 d 6 h 15 min, under Zoom's ten days after an uninstall,
-- because these rooms deliberately have no uninstall hook.

-- One definition of a room's deadline, for the scheduled expiry and for a
-- host's Close (which records the deadline, not the late job, if it passed).
-- A question can only be asked while the room is open, so a first question
-- is always inside the 48 hours; the filter states it rather than relying on it.
create or replace function public.zoom_room_deadline(p_room_id uuid)
returns timestamptz language sql stable security invoker set search_path='' as $$
  select coalesce(
    (select min(q.created_at) from public.questions q
      where q.room_id = r.id and q.created_at < r.opened_at + interval '48 hours') + interval '6 hours',
    r.opened_at + interval '48 hours'
  ) from public.rooms r where r.id = p_room_id;
$$;

create or replace function public.expire_zoom_rooms(p_workspace_id uuid default null)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare
  v_workspace uuid; v_room record; v_now timestamptz := clock_timestamp();
  v_closed integer := 0; v_deleted integer := 0; v_empty integer := 0; v_count integer;
  -- 48 hours to start, 6 more after the first question, then 7 days closed:
  -- their sum, plus one expiry run, must stay under ten days (header). The
  -- first two live in zoom_room_deadline; these name them for the unit test.
  v_start_within interval := interval '48 hours';
  v_after_first_question interval := interval '6 hours';
  v_closed_retention interval := interval '7 days';
begin
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('askone:zoom:lifecycle',0));
  for v_workspace in select id from public.workspaces
    where kind='zoom' and (p_workspace_id is null or id=p_workspace_id) order by id for update
  loop
    for v_room in select r.id, public.zoom_room_deadline(r.id) as deadline from public.rooms r
      where r.workspace_id=v_workspace and r.status='open' order by r.id for update
    loop
      continue when v_room.deadline > v_now;
      -- Close at the deadline, not at the delayed job execution timestamp.
      update public.rooms set status='closed',closed_at=v_room.deadline,
        purge_after=v_room.deadline+v_closed_retention where id=v_room.id;
      update public.surveys set status='closed',closed_at=v_room.deadline
        where room_id=v_room.id and status='live';
      v_closed := v_closed+1;
    end loop;
    delete from public.rooms where workspace_id=v_workspace and status='closed'
      and closed_at <= v_now-v_closed_retention;
    get diagnostics v_count = row_count; v_deleted := v_deleted+v_count;
    delete from public.workspaces where id=v_workspace and not exists
      (select 1 from public.rooms where workspace_id=v_workspace);
    get diagnostics v_count = row_count; v_empty := v_empty+v_count;
  end loop;
  delete from public.zoom_keep_tickets where expires_at <= v_now;
  delete from public.zoom_host_handoffs where expires_at <= v_now;
  delete from public.zoom_start_usage where day < (v_now at time zone 'UTC')::date;
  return jsonb_build_object('closed',v_closed,'deleted',v_deleted,'workspaces',v_empty);
end; $$;

create or replace function public.start_zoom_room(
  p_user_hash text,p_user_day_hash text,p_ip_day_hash text,p_day date,
  p_code text,p_local_time text,p_request_id uuid,p_confirm_room_id uuid default null
) returns jsonb language plpgsql security invoker set search_path='' as $$
declare
  v_workspace public.workspaces; v_room public.rooms; v_previous public.rooms;
  v_now timestamptz; v_day date; v_limit text; v_questions integer;
begin
  if p_user_hash is null or p_user_hash !~ '^[0-9a-f]{64}$'
    or p_user_day_hash is null or p_user_day_hash !~ '^[0-9a-f]{64}$'
    or p_ip_day_hash is null or p_ip_day_hash !~ '^[0-9a-f]{64}$'
    or p_request_id is null or p_local_time is null or p_local_time !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
    or p_code is null or p_code !~ '^[A-Z0-9]{6}$' then raise exception 'invalid_zoom_start'; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('askone:zoom:lifecycle',0));
  v_now := clock_timestamp(); v_day := (v_now at time zone 'UTC')::date;
  -- Daily HMACs are computed by the server; retry across UTC midnight rather
  -- than accidentally accepting yesterday's key into today's allowance.
  if p_day is distinct from v_day then raise exception 'zoom_day_changed'; end if;
  select * into v_workspace from public.workspaces where kind='zoom' and zoom_user_hash=p_user_hash for update;
  if found then
    perform public.expire_zoom_rooms(v_workspace.id);
    select * into v_workspace from public.workspaces where kind='zoom' and zoom_user_hash=p_user_hash for update;
  end if;
  -- IDs equal the request UUID. Replays remain safe after close or keep; a
  -- moved room is refused rather than starting another room with that intent.
  select * into v_room from public.rooms where id=p_request_id for update;
  if found then
    if v_workspace.id is null or v_room.workspace_id <> v_workspace.id
      or v_room.name is distinct from ('Q&A, ' || p_local_time) then raise exception 'request_conflict'; end if;
    return jsonb_build_object('kind','started','room',to_jsonb(v_room));
  end if;
  if exists(select 1 from public.zoom_start_usage where request_id=p_request_id) then raise exception 'request_conflict'; end if;
  select * into v_previous from public.rooms where workspace_id=v_workspace.id and status='open' for update;
  if found and p_confirm_room_id is distinct from v_previous.id then
    select count(*) into v_questions from public.questions where room_id=v_previous.id;
    return jsonb_build_object('kind','confirmation','room',jsonb_build_object(
      'id',v_previous.id,'code',v_previous.code,'name',v_previous.name,'questionCount',v_questions));
  end if;
  if (select count(*) from public.zoom_start_usage where day=v_day and user_day_hash=p_user_day_hash) >= 10 then v_limit := 'user';
  elsif (select count(*) from public.zoom_start_usage where day=v_day and ip_day_hash=p_ip_day_hash) >= 30 then v_limit := 'ip';
  elsif (select count(*) from public.zoom_start_usage where day=v_day) >= 500 then v_limit := 'global'; end if;
  if v_limit is not null then
    -- Returning a refusal commits inline expiry; raising would undo it.
    return jsonb_build_object('kind','limited','limit',v_limit,'retryAfter',greatest(1,
      ceil(extract(epoch from ((v_day+1)::timestamp at time zone 'UTC')-v_now))::integer));
  end if;
  if v_workspace.id is null then
    insert into public.workspaces(kind,zoom_user_hash) values('zoom',p_user_hash) returning * into v_workspace;
  end if;
  if v_previous.id is not null then
    update public.rooms set status='closed',closed_at=v_now,purge_after=v_now+interval '7 days' where id=v_previous.id;
    update public.surveys set status='closed',closed_at=v_now where room_id=v_previous.id and status='live';
  end if;
  insert into public.rooms(id,workspace_id,code,name,status,opened_at,participant_cap,
    moderated,moderation,ai_question_allowance,branding_enabled,request_id)
    values(p_request_id,v_workspace.id,p_code,'Q&A, ' || p_local_time,'open',v_now,100,true,'ai',1000,false,p_request_id)
    returning * into v_room;
  insert into public.zoom_start_usage(request_id,workspace_id,day,user_day_hash,ip_day_hash)
    values(p_request_id,v_workspace.id,v_day,p_user_day_hash,p_ip_day_hash);
  return jsonb_build_object('kind','started','room',to_jsonb(v_room));
end; $$;

create or replace function public.close_zoom_room(p_user_hash text,p_room_id uuid)
returns public.rooms language plpgsql security invoker set search_path='' as $$
declare v_workspace uuid; v_room public.rooms; v_closed timestamptz;
begin
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('askone:zoom:lifecycle',0));
  select w.id into v_workspace from public.workspaces w join public.rooms r on r.workspace_id=w.id
    where w.kind='zoom' and w.zoom_user_hash=p_user_hash and r.id=p_room_id for update of w;
  if not found then raise exception 'room_not_found' using errcode='PT404'; end if;
  select * into v_room from public.rooms where id=p_room_id and workspace_id=v_workspace for update;
  if not found then raise exception 'room_not_found' using errcode='PT404'; end if;
  if v_room.status='open' then
    v_closed := least(clock_timestamp(),public.zoom_room_deadline(p_room_id));
    update public.rooms set status='closed',closed_at=v_closed,purge_after=v_closed+interval '7 days'
      where id=p_room_id returning * into v_room;
    update public.surveys set status='closed',closed_at=v_closed where room_id=p_room_id and status='live';
  end if;
  return v_room;
end; $$;

revoke all on function public.zoom_room_deadline(uuid) from public,anon,authenticated;
grant execute on function public.zoom_room_deadline(uuid) to service_role;
