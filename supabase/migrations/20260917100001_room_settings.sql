-- Design stage D. Names and moderation remain editable in every lifecycle.
-- Starts and hard deletion remain prepared-only. All functions are server-only.

create or replace function public.update_room_name(p_room_id uuid, p_name text)
returns public.rooms language plpgsql security invoker set search_path = '' as $$
declare v_room public.rooms;
begin
  update public.rooms set name=p_name where id=p_room_id returning * into v_room;
  if not found then raise exception 'room_not_found' using errcode='PT404'; end if;
  return v_room;
end; $$;

-- Details never carry a stale moderation value. The old prepared-only signature
-- is removed, rather than leaving a second path that bypasses confirmation.
drop function if exists public.update_prepared_room(uuid,text,boolean,timestamptz,text);
create or replace function public.update_prepared_room(
  p_room_id uuid, p_name text, p_starts_at timestamptz default null, p_starts_tz text default null
) returns public.rooms language plpgsql security invoker set search_path = '' as $$
declare v_room public.rooms;
begin
  select * into v_room from public.rooms where id=p_room_id for update;
  if not found then raise exception 'room_not_found' using errcode='PT404'; end if;
  if v_room.status <> 'prepared' then raise exception 'room_not_prepared' using errcode='P0002'; end if;
  if p_starts_tz is not null and pg_catalog.char_length(p_starts_tz) not between 1 and 64 then
    raise exception 'invalid_starts_tz';
  end if;
  update public.rooms set name=p_name,starts_at=p_starts_at,starts_tz=p_starts_tz
    where id=p_room_id returning * into v_room;
  return v_room;
end; $$;

-- One statement/snapshot binds the displayed count to the exact pending IDs.
-- The digest is a change detector, not an authorization credential. Plain
-- question bodies, participant identities and tokens never leave this read.
create or replace function public.room_moderation_state(p_room_id uuid)
returns jsonb language sql stable security invoker set search_path = '' as $$
  select jsonb_build_object('moderated',r.moderated,
    'pendingCount',count(q.id)::integer,
    'pendingToken',pg_catalog.md5(coalesce(pg_catalog.string_agg(q.id::text,',' order by q.id),'')))
  from public.rooms r left join public.questions q on q.room_id=r.id and q.status='pending'
  where r.id=p_room_id group by r.id,r.moderated;
$$;

create or replace function public.set_room_moderation(
  p_room_id uuid, p_moderated boolean, p_pending_token text
) returns jsonb language plpgsql security invoker set search_path = '' as $$
declare v_room public.rooms; v_state jsonb;
begin
  if p_moderated is null or p_pending_token is null or p_pending_token !~ '^[0-9a-f]{32}$' then
    raise exception 'invalid_moderation_confirmation';
  end if;
  -- Exclusive room lock serializes settings, close/open and admission. Asking
  -- already takes a shared room lock in lock_participant BEFORE reading the
  -- moderation flag; set_question_status below does the same before transitions.
  -- No token lock is acquired here: asks and bans take token locks first.
  select * into v_room from public.rooms where id=p_room_id for update;
  if not found then raise exception 'room_not_found' using errcode='PT404'; end if;
  if v_room.moderated=p_moderated then
    -- Desired-state retries never re-approve a question manually sent back
    -- after the first successful switch. They have no question side effects.
    return jsonb_build_object('applied',true);
  end if;
  if not p_moderated then
    -- Bans do not take room locks and may remove pending rows. Lock the exact
    -- set in question-id order (also used by ban_participant), then take a NEW
    -- READ COMMITTED snapshot after waiting. A banned/hidden row is never
    -- resurrected, and a replacement at the same count changes the digest.
    perform q.id from public.questions q where q.room_id=p_room_id and q.status='pending'
      order by q.id for update;
    v_state := public.room_moderation_state(p_room_id);
    if (v_state->>'pendingToken') is distinct from p_pending_token then
      return jsonb_build_object('applied',false,'confirmation',v_state);
    end if;
    update public.questions set status='approved' where room_id=p_room_id and status='pending';
  end if;
  -- Enabling changes only the rule for future asks. Existing approved,
  -- answered, hidden and manually held questions keep their status and pins.
  update public.rooms set moderated=p_moderated where id=p_room_id;
  return jsonb_build_object('applied',true);
end; $$;

create or replace function public.set_question_status(p_question_id uuid,p_room_id uuid,p_from text[],p_to text)
returns public.questions language plpgsql security invoker set search_path = '' as $$
declare v_q public.questions;
begin
  if p_to not in ('pending','approved','hidden','answered') then raise exception 'invalid_status'; end if;
  -- A manual send-back remains valid with automatic moderation off. Serialize
  -- it with the switch so no new pending row slips into a confirmed bulk approve.
  perform 1 from public.rooms where id=p_room_id for share;
  update public.questions set status=p_to, pinned=case when p_to='approved' then pinned else false end
    where id=p_question_id and room_id=p_room_id and status=any(p_from) and status <> 'hidden'
    returning * into v_q;
  if not found then raise exception 'question_not_moderatable' using errcode='P0002'; end if;
  return v_q;
end; $$;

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
  -- Multiple-question writers acquire row locks in the same order. Bans span
  -- rooms but take no room lock, so they cannot invert token -> room ordering.
  perform q.id from public.questions q where q.status <> 'hidden' and q.participant_id in (
    select p.id from public.participants p join public.rooms r on r.id=p.room_id
    where r.workspace_id=v_workspace and p.token_hash=v_token
  ) order by q.id for update;
  update public.questions q set status='hidden', pinned=false
    where q.status <> 'hidden' and q.participant_id in (
      select p.id from public.participants p join public.rooms r on r.id=p.room_id
      where r.workspace_id=v_workspace and p.token_hash=v_token
    );
  get diagnostics v_count = row_count;
  return v_count;
end; $$;

revoke all on function public.update_room_name(uuid,text) from public,anon,authenticated;
revoke all on function public.update_prepared_room(uuid,text,timestamptz,text) from public,anon,authenticated;
revoke all on function public.room_moderation_state(uuid) from public,anon,authenticated;
revoke all on function public.set_room_moderation(uuid,boolean,text) from public,anon,authenticated;
revoke all on function public.set_question_status(uuid,uuid,text[],text) from public,anon,authenticated;
revoke all on function public.ban_participant(uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.update_room_name(uuid,text) to service_role;
grant execute on function public.update_prepared_room(uuid,text,timestamptz,text) to service_role;
grant execute on function public.room_moderation_state(uuid) to service_role;
grant execute on function public.set_room_moderation(uuid,boolean,text) to service_role;
grant execute on function public.set_question_status(uuid,uuid,text[],text) to service_role;
grant execute on function public.ban_participant(uuid,uuid,text) to service_role;
