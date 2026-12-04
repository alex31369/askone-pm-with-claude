-- L6 review round 1 (2026-10-02). Two changes to the Meet sign-in handshake:
-- 1. A per-address limit. Starting a sign-in is anonymous, so one address
--    could fill the table to its global cap and shut Meet sign-in for everyone;
--    each row now carries a daily keyed hash of the starting address (never
--    the address), the same derivation as the Zoom start counters.
-- 2. The 15-minute expiry job deletes expired handshakes, so a completed row
--    that no panel picked up (it holds the keyed account hash) does not wait
--    for the next sign-in to be removed. The function body is
--    20261003120001's with that one statement added.
alter table public.meet_sign_ins add column if not exists ip_hash text check (ip_hash is null or ip_hash ~ '^[0-9a-f]{64}$');
create index if not exists meet_sign_ins_ip_idx on public.meet_sign_ins(ip_hash, expires_at);

create or replace function public.expire_zoom_rooms(p_workspace_id uuid default null)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare
  v_workspace uuid; v_room record; v_now timestamptz := clock_timestamp();
  v_closed integer := 0; v_deleted integer := 0; v_empty integer := 0; v_count integer;
  -- 48 hours open, then 7 days closed: their sum, plus one expiry run, must
  -- stay under ten days (header). The 48 lives in zoom_room_deadline; this
  -- names it for the unit test that holds the two in agreement.
  v_open_max interval := interval '48 hours';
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
  -- Meet sign-in handshakes (L6): open, completed or abandoned, none outlives its ten minutes plus one run.
  delete from public.meet_sign_ins where expires_at <= v_now;
  delete from public.zoom_start_usage where day < (v_now at time zone 'UTC')::date;
  return jsonb_build_object('closed',v_closed,'deleted',v_deleted,'workspaces',v_empty);
end; $$;
