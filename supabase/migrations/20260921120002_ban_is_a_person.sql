-- K2 follow-up: a ban is a person's decision, so it stops claiming to be the
-- model's. `20260919200000` predates the three-valued mode and is applied, so
-- `ban_participant` is replaced here rather than edited.

create or replace function public.ban_participant(p_room_id uuid,p_participant_id uuid,p_banned_by text)
returns timestamptz language plpgsql security invoker set search_path = '' as $$
declare v_workspace uuid; v_token text; v_now timestamptz := clock_timestamp(); v_expires timestamptz;
begin
  select r.workspace_id,p.token_hash into v_workspace,v_token
    from public.participants p join public.rooms r on r.id=p.room_id
    where p.id=p_participant_id and p.room_id=p_room_id;
  if v_workspace is null then raise exception 'participant_not_found' using errcode='P0002'; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(v_workspace::text || ':' || v_token,0));
  v_expires := v_now + interval '24 hours';
  insert into public.participant_bans(workspace_id,token_hash,banned_at,expires_at,banned_by)
    values(v_workspace,v_token,v_now,v_expires,p_banned_by)
    on conflict(workspace_id,token_hash) do update
      set banned_at=excluded.banned_at,expires_at=excluded.expires_at,banned_by=excluded.banned_by;
  -- Multiple-question writers acquire row locks in the same order. Bans span
  -- rooms but take no room lock, so they cannot invert token -> room ordering.
  perform q.id from public.questions q where q.status <> 'hidden' and q.participant_id in (
    select p.id from public.participants p join public.rooms r on r.id=p.room_id
    where r.workspace_id=v_workspace and p.token_hash=v_token
  ) order by q.id for update;
  -- `moderation_source='person'` is the load-bearing half under K2. A ban is a
  -- person's decision, and saying so is what keeps a banned row out of the
  -- `ai_rejected` recovery list, which is exactly `hidden` + `ai`. Without it an
  -- AI-*approved* question — which keeps `moderation_source='ai'` for life,
  -- because `complete_ai_moderation` never rewrites it — was filed under
  -- "Rejected by AI" the moment its author was banned: a false label, and one
  -- click from `set_question_status`'s hidden->approved exception putting it
  -- back on the wall behind the speaker while the person is still banned.
  -- the data model already says a ban that leaves content on the projector is a ban in
  -- name only. Fixing it here rather than carving bans out of the recovery
  -- query keeps one meaning for `hidden` + `ai`: the model hid this, nobody else.
  update public.questions q set status='hidden', pinned=false, moderation_source='person'
    where q.status <> 'hidden' and q.participant_id in (
      select p.id from public.participants p join public.rooms r on r.id=p.room_id
      where r.workspace_id=v_workspace and p.token_hash=v_token
    );
  -- Existing cloud responses stay hidden after expiry for the same reason that
  -- existing questions do: neither table records that a ban caused the hide.
  update public.survey_text_answers a set status='hidden'
    where a.status='approved' and a.participant_id in (
      select p.id from public.participants p join public.rooms r on r.id=p.room_id
      where r.workspace_id=v_workspace and p.token_hash=v_token);
  return v_expires;
end; $$;
revoke all on function public.ban_participant(uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.ban_participant(uuid,uuid,text) to service_role;
