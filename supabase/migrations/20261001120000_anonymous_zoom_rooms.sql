-- L1 stage 1: authenticated Zoom context -> hash-only anonymous workspace.
-- No OAuth exchange, member credential, public cron endpoint or RLS policy.
-- New objects revoke public grants; existing applied migrations stay intact.

alter table public.workspaces add column if not exists zoom_user_hash text;
alter table public.workspaces drop constraint if exists workspaces_kind_check;
alter table public.workspaces add constraint workspaces_kind_check
  check (kind in ('personal', 'organization', 'zoom'));
alter table public.workspaces drop constraint if exists workspaces_owner_matches_kind;
alter table public.workspaces add constraint workspaces_owner_matches_kind check (
  (kind = 'personal' and clerk_user_id is not null and clerk_org_id is null and zoom_user_hash is null)
  or (kind = 'organization' and clerk_org_id is not null and clerk_user_id is null and zoom_user_hash is null)
  or (kind = 'zoom' and clerk_user_id is null and clerk_org_id is null
    and zoom_user_hash is not null and zoom_user_hash ~ '^[0-9a-f]{64}$')
);
create unique index if not exists workspaces_zoom_user_hash_key
  on public.workspaces(zoom_user_hash) where zoom_user_hash is not null;

-- A bounded, one-day ledger supplies user/IP/global counters. Daily user keys
-- survive a keep/delete without retaining the stable Zoom hash. The workspace
-- FK is nulled on deletion. No address, uid or stable user hash is stored here.
create table if not exists public.zoom_start_usage (
  request_id uuid primary key,
  workspace_id uuid references public.workspaces(id) on delete set null,
  day date not null,
  user_day_hash text not null check (user_day_hash ~ '^[0-9a-f]{64}$'),
  ip_day_hash text not null check (ip_day_hash ~ '^[0-9a-f]{64}$'),
  created_at timestamptz not null default now()
);
create index if not exists zoom_start_usage_user_day_idx on public.zoom_start_usage(day,user_day_hash);
create index if not exists zoom_start_usage_ip_day_idx on public.zoom_start_usage(day,ip_day_hash);
create index if not exists zoom_start_usage_workspace_idx on public.zoom_start_usage(workspace_id);

create table if not exists public.zoom_keep_tickets (
  token_hash text primary key check (token_hash ~ '^[0-9a-f]{64}$'),
  workspace_id uuid not null unique references public.workspaces(id) on delete cascade,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  constraint zoom_keep_tickets_expiry_check check (expires_at > created_at)
);
create index if not exists zoom_keep_tickets_expiry_idx on public.zoom_keep_tickets(expires_at);

create table if not exists public.job_runs (
  job text not null check (job = 'zoom-expiry'),
  slot timestamptz not null,
  primary key (job,slot)
);

alter table public.zoom_start_usage enable row level security;
alter table public.zoom_keep_tickets enable row level security;
alter table public.job_runs enable row level security;
revoke all on public.zoom_start_usage, public.zoom_keep_tickets, public.job_runs from public,anon,authenticated;
grant all on public.zoom_start_usage, public.zoom_keep_tickets, public.job_runs to service_role;

-- All Zoom lifecycle transactions take one advisory lock before workspace ->
-- room locks. At 500 starts/day this intentionally serializes the small global
-- quota check and keeps start/keep/expiry from deadlocking or racing a delete.
-- Per-workspace expiry is used inline; the scheduled no-argument call also
-- guarantees eventual deletion when no host returns.
create or replace function public.expire_zoom_rooms(p_workspace_id uuid default null)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare
  v_workspace uuid; v_room public.rooms; v_now timestamptz := clock_timestamp();
  v_closed integer := 0; v_deleted integer := 0; v_empty integer := 0; v_count integer;
  -- Their sum must stay under ten days: Zoom requires deletion within ten
  -- days of uninstall, and these rooms deliberately have no uninstall hook.
  v_open_lifetime interval := interval '6 hours';
  v_closed_retention interval := interval '7 days';
begin
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('askone:zoom:lifecycle',0));
  for v_workspace in select id from public.workspaces
    where kind='zoom' and (p_workspace_id is null or id=p_workspace_id) order by id for update
  loop
    for v_room in select * from public.rooms where workspace_id=v_workspace
      and status='open' and opened_at <= v_now-v_open_lifetime order by id for update
    loop
      -- Close at the deadline, not at the delayed job execution timestamp.
      update public.rooms set status='closed',closed_at=v_room.opened_at+v_open_lifetime,
        purge_after=v_room.opened_at+v_open_lifetime+v_closed_retention where id=v_room.id;
      update public.surveys set status='closed',closed_at=v_room.opened_at+v_open_lifetime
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

-- Re-resolve ownership in the same snapshot as the private waiting rows. A
-- preceding application lookup alone could race the keep transaction and
-- disclose a newly member-owned room to its former anonymous host.
create or replace function public.zoom_host_panel(p_user_hash text,p_code text default null)
returns jsonb language sql stable security invoker set search_path='' as $$
  select jsonb_build_object(
    'room',jsonb_build_object('id',r.id,'code',r.code,'name',r.name,'status',r.status,
      'questionCount',(select count(*) from public.questions q where q.room_id=r.id)),
    'waitingCount',(select count(*) from public.questions q where q.room_id=r.id and q.status='pending'),
    'waiting',coalesce((select jsonb_agg(jsonb_build_object('id',q.id,'text',q.body,'byName',q.display_name)
      order by q.created_at,q.id) from (
        select q.id,q.body,q.created_at,p.display_name from public.questions q
          left join public.participants p on p.id=q.participant_id
          where q.room_id=r.id and q.status='pending' order by q.created_at,q.id limit 10
      ) q),'[]'::jsonb)
  ) from public.rooms r join public.workspaces w on w.id=r.workspace_id
    where w.kind='zoom' and w.zoom_user_hash=p_user_hash
      and ((p_code is null and r.status='open') or (p_code is not null and r.code=upper(p_code)))
    order by r.opened_at desc,r.id limit 1;
$$;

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
    v_closed := least(clock_timestamp(),v_room.opened_at+interval '6 hours');
    update public.rooms set status='closed',closed_at=v_closed,purge_after=v_closed+interval '7 days'
      where id=p_room_id returning * into v_room;
    update public.surveys set status='closed',closed_at=v_closed where room_id=p_room_id and status='live';
  end if;
  return v_room;
end; $$;

create or replace function public.moderate_zoom_question(
  p_user_hash text,p_room_id uuid,p_question_id uuid,p_approve boolean
) returns public.questions language plpgsql security invoker set search_path='' as $$
declare v_workspace uuid; v_question public.questions; v_to text;
begin
  if p_approve is null then raise exception 'invalid_zoom_moderation'; end if;
  select w.id into v_workspace from public.workspaces w join public.rooms r on r.workspace_id=w.id
    where w.kind='zoom' and w.zoom_user_hash=p_user_hash and r.id=p_room_id for share of w;
  if not found then raise exception 'room_not_found' using errcode='PT404'; end if;
  perform 1 from public.rooms where id=p_room_id and workspace_id=v_workspace for share;
  if not found then raise exception 'room_not_found' using errcode='PT404'; end if;
  v_to := case when p_approve then 'approved' else 'hidden' end;
  select * into v_question from public.questions where id=p_question_id and room_id=p_room_id for update;
  if not found or not (v_question.status='pending'
    or (v_question.status=v_to and v_question.moderation_source='person')) then
    raise exception 'question_not_moderatable' using errcode='PT404';
  end if;
  update public.questions set status=v_to,moderation_source='person',pinned=false
    where id=p_question_id returning * into v_question;
  return v_question;
end; $$;

create or replace function public.issue_zoom_keep_ticket(p_user_hash text,p_room_id uuid,p_ticket_hash text)
returns public.zoom_keep_tickets language plpgsql security invoker set search_path='' as $$
declare v_workspace uuid; v_ticket public.zoom_keep_tickets; v_now timestamptz := clock_timestamp();
begin
  if p_ticket_hash is null or p_ticket_hash !~ '^[0-9a-f]{64}$' then raise exception 'invalid_keep_ticket'; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('askone:zoom:lifecycle',0));
  select w.id into v_workspace from public.workspaces w join public.rooms r on r.workspace_id=w.id
    where w.kind='zoom' and w.zoom_user_hash=p_user_hash and r.id=p_room_id for update of w;
  if not found then raise exception 'room_not_found' using errcode='PT404'; end if;
  perform public.expire_zoom_rooms(v_workspace);
  if not exists(select 1 from public.rooms where id=p_room_id and workspace_id=v_workspace) then
    raise exception 'room_not_found' using errcode='PT404';
  end if;
  select * into v_ticket from public.zoom_keep_tickets where token_hash=p_ticket_hash;
  if found then
    if v_ticket.workspace_id <> v_workspace or v_ticket.expires_at <= v_now then raise exception 'invalid_keep_ticket' using errcode='PT404'; end if;
    return v_ticket;
  end if;
  -- A new ticket invalidates the earlier one. The bearer is shown only once.
  delete from public.zoom_keep_tickets where workspace_id=v_workspace;
  insert into public.zoom_keep_tickets(token_hash,workspace_id,created_at,expires_at)
    values(p_ticket_hash,v_workspace,v_now,v_now+interval '1 hour') returning * into v_ticket;
  return v_ticket;
end; $$;

create or replace function public.keep_zoom_rooms(p_ticket_hash text,p_workspace_id uuid,p_open_limit integer)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare v_ticket public.zoom_keep_tickets; v_source uuid; v_now timestamptz; v_room public.rooms;
  v_moved integer; v_closed_code text := null;
begin
  if p_open_limit is null or p_open_limit < 1 then raise exception 'invalid_limit'; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('askone:zoom:lifecycle',0));
  v_now := clock_timestamp();
  select * into v_ticket from public.zoom_keep_tickets where token_hash=p_ticket_hash and expires_at > v_now;
  if not found then raise exception 'invalid_keep_ticket' using errcode='PT404'; end if;
  v_source := v_ticket.workspace_id;
  -- Member authorization precedes this RPC in zoom-keep.ts. SQL independently
  -- refuses a Zoom/personal/missing target and locks its allowance with normal
  -- member room openings. Never accept a Zoom cookie on the member surface.
  perform id from public.workspaces where id in (v_source,p_workspace_id) order by id for update;
  if not exists(select 1 from public.workspaces where id=p_workspace_id and kind='organization')
    or not exists(select 1 from public.workspaces where id=v_source and kind='zoom') then
    raise exception 'workspace_not_found' using errcode='PT404'; end if;
  perform public.expire_zoom_rooms(v_source);
  select * into v_ticket from public.zoom_keep_tickets where token_hash=p_ticket_hash and expires_at > clock_timestamp() for update;
  if not found then raise exception 'invalid_keep_ticket' using errcode='PT404'; end if;
  perform id from public.rooms where workspace_id=v_source order by id for update;
  select * into v_room from public.rooms where workspace_id=v_source and status='open';
  if found and (select count(*) from public.rooms where workspace_id=p_workspace_id and status='open') >= p_open_limit then
    -- Keep all content; close the incoming room, leaving the organization's
    -- existing sessions alone. Stage 2 must disclose this before confirmation.
    update public.rooms set status='closed',closed_at=v_now,purge_after=v_now+interval '7 days' where id=v_room.id;
    update public.surveys set status='closed',closed_at=v_now where room_id=v_room.id and status='live';
    v_closed_code := v_room.code;
  end if;
  -- Creation request IDs are anonymous intents, not member creation retries.
  -- Clearing them also avoids a target-workspace request-key collision.
  update public.rooms set workspace_id=p_workspace_id,request_id=null,
    purge_after=case when status='closed' then closed_at+interval '30 days' else null end
    where workspace_id=v_source;
  get diagnostics v_moved = row_count;
  -- Move today's reservations as well: keeping must not reset fair use or
  -- discard already-spent classifications. Question reservation markers stay.
  insert into public.ai_moderation_usage(workspace_id,day,count)
    select p_workspace_id,day,count from public.ai_moderation_usage where workspace_id=v_source
    on conflict(workspace_id,day) do update set count=public.ai_moderation_usage.count+excluded.count;
  delete from public.workspaces where id=v_source;
  return jsonb_build_object('moved',v_moved,'closedCode',v_closed_code);
end; $$;

create or replace function public.run_zoom_expiry()
returns jsonb language plpgsql security invoker set search_path='' as $$
declare v_slot timestamptz; v_inserted integer; v_now timestamptz := clock_timestamp();
begin
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('askone:zoom:lifecycle',0));
  v_slot := pg_catalog.date_trunc('hour',v_now) + pg_catalog.floor(extract(minute from v_now)/15)*interval '15 minutes';
  insert into public.job_runs(job,slot) values('zoom-expiry',v_slot) on conflict do nothing;
  get diagnostics v_inserted = row_count;
  if v_inserted=0 then return jsonb_build_object('skipped',true); end if;
  delete from public.job_runs where job='zoom-expiry' and slot < v_now-interval '7 days';
  return public.expire_zoom_rooms();
end; $$;

revoke all on function public.expire_zoom_rooms(uuid) from public,anon,authenticated;
revoke all on function public.start_zoom_room(text,text,text,date,text,text,uuid,uuid) from public,anon,authenticated;
revoke all on function public.close_zoom_room(text,uuid) from public,anon,authenticated;
revoke all on function public.zoom_host_panel(text,text) from public,anon,authenticated;
revoke all on function public.moderate_zoom_question(text,uuid,uuid,boolean) from public,anon,authenticated;
revoke all on function public.issue_zoom_keep_ticket(text,uuid,text) from public,anon,authenticated;
revoke all on function public.keep_zoom_rooms(text,uuid,integer) from public,anon,authenticated;
revoke all on function public.run_zoom_expiry() from public,anon,authenticated;
grant execute on function public.expire_zoom_rooms(uuid) to service_role;
grant execute on function public.start_zoom_room(text,text,text,date,text,text,uuid,uuid) to service_role;
grant execute on function public.close_zoom_room(text,uuid) to service_role;
grant execute on function public.zoom_host_panel(text,text) to service_role;
grant execute on function public.moderate_zoom_question(text,uuid,uuid,boolean) to service_role;
grant execute on function public.issue_zoom_keep_ticket(text,uuid,text) to service_role;
grant execute on function public.keep_zoom_rooms(text,uuid,integer) to service_role;
grant execute on function public.run_zoom_expiry() to service_role;

-- Supabase-supported pg_cron; the named schedule replaces itself on replay.
-- A failed extension installation must fail the migration, never silently
-- ship rooms whose promised deletion cannot happen.
create extension if not exists pg_cron;
select cron.schedule('askone-zoom-expiry','*/15 * * * *','select public.run_zoom_expiry();');
