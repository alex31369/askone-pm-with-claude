-- L4, revised (owner, 2026-10-02): an anonymous room closes 48 hours after it
-- opens, full stop. 20261003120000 also closed it 6 hours after its first
-- question, so a host who posted a test question the evening before an event
-- found the room closed before the event began. The longest stay is now 48 h:
-- 48 h + 7 d + one 15-minute expiry run = 9 d 15 min, under Zoom's ten days
-- after an uninstall without an uninstall hook. A host's Close after a missed
-- deadline still records the deadline (close_zoom_room calls this function).

create or replace function public.zoom_room_deadline(p_room_id uuid)
returns timestamptz language sql stable security invoker set search_path='' as $$
  select r.opened_at + interval '48 hours' from public.rooms r where r.id = p_room_id;
$$;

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
  delete from public.zoom_start_usage where day < (v_now at time zone 'UTC')::date;
  return jsonb_build_object('closed',v_closed,'deleted',v_deleted,'workspaces',v_empty);
end; $$;

revoke all on function public.zoom_room_deadline(uuid) from public,anon,authenticated;
grant execute on function public.zoom_room_deadline(uuid) to service_role;
