-- L2: open the anonymous Zoom host panel on another screen.
-- Zoom's app webview cannot open a browser, so the panel shows a one-time
-- link to copy (and a QR code). Redeeming it gives that browser the same
-- hash-only host cookie. Only the code's hash is stored; it is single use,
-- lives ten minutes, and goes with the anonymous workspace.

create table if not exists public.zoom_host_handoffs (
  token_hash text primary key check (token_hash ~ '^[0-9a-f]{64}$'),
  workspace_id uuid not null unique references public.workspaces(id) on delete cascade,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  constraint zoom_host_handoffs_expiry_check check (expires_at > created_at)
);
create index if not exists zoom_host_handoffs_expiry_idx on public.zoom_host_handoffs(expires_at);
alter table public.zoom_host_handoffs enable row level security;
revoke all on public.zoom_host_handoffs from public,anon,authenticated;
grant all on public.zoom_host_handoffs to service_role;

-- Issuing a new link voids the previous one. The workspace must already
-- exist: the panel offers the link only to a host who has started a room.
create or replace function public.issue_zoom_host_handoff(p_user_hash text,p_ticket_hash text)
returns public.zoom_host_handoffs language plpgsql security invoker set search_path='' as $$
declare v_workspace uuid; v_row public.zoom_host_handoffs; v_now timestamptz := clock_timestamp();
begin
  if p_user_hash is null or p_user_hash !~ '^[0-9a-f]{64}$'
    or p_ticket_hash is null or p_ticket_hash !~ '^[0-9a-f]{64}$' then raise exception 'invalid_handoff'; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('askone:zoom:lifecycle',0));
  select id into v_workspace from public.workspaces
    where kind='zoom' and zoom_user_hash=p_user_hash for update;
  if not found then raise exception 'workspace_not_found' using errcode='PT404'; end if;
  delete from public.zoom_host_handoffs where workspace_id=v_workspace;
  insert into public.zoom_host_handoffs(token_hash,workspace_id,created_at,expires_at)
    values(p_ticket_hash,v_workspace,v_now,v_now+interval '10 minutes') returning * into v_row;
  return v_row;
end; $$;

-- Single use: the row is deleted in the same statement that reads it, so two
-- concurrent redemptions cannot both succeed. Returns the host's hash, which
-- the caller signs into a cookie, and the code of their open room, if any.
create or replace function public.redeem_zoom_host_handoff(p_ticket_hash text)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare v_workspace uuid; v_hash text; v_code text;
begin
  if p_ticket_hash is null or p_ticket_hash !~ '^[0-9a-f]{64}$' then return null; end if;
  delete from public.zoom_host_handoffs where token_hash=p_ticket_hash and expires_at > clock_timestamp()
    returning workspace_id into v_workspace;
  if v_workspace is null then return null; end if;
  select zoom_user_hash into v_hash from public.workspaces where id=v_workspace and kind='zoom';
  if v_hash is null then return null; end if;
  select code into v_code from public.rooms where workspace_id=v_workspace and status='open'
    order by opened_at desc limit 1;
  return jsonb_build_object('userHash',v_hash,'openRoomCode',v_code);
end; $$;

-- The scheduled expiry also drops spent-by-time links. Same body as
-- 20261001120000 plus one delete; the durations and their comment are unchanged.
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
  delete from public.zoom_host_handoffs where expires_at <= v_now;
  delete from public.zoom_start_usage where day < (v_now at time zone 'UTC')::date;
  return jsonb_build_object('closed',v_closed,'deleted',v_deleted,'workspaces',v_empty);
end; $$;

revoke all on function public.issue_zoom_host_handoff(text,text) from public,anon,authenticated;
revoke all on function public.redeem_zoom_host_handoff(text) from public,anon,authenticated;
grant execute on function public.issue_zoom_host_handoff(text,text) to service_role;
grant execute on function public.redeem_zoom_host_handoff(text) to service_role;
