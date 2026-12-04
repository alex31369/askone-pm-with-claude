-- `20260921120002` taught the ban to say a person made the decision, and scoped
-- that to the rows a ban actually changes — `status <> 'hidden'`. That left the
-- rows the model had already hidden still stamped `ai`, which is the same
-- defect one row over: `hidden` + `ai` *is* the recovery list, and
-- `set_question_status` lets exactly that pair travel back to `approved`. So a
-- participant whose question the model rejected, and who is then banned, keeps
-- a row under "Rejected by AI" with an Approve beside it — one click from the
-- wall behind the speaker while they are still banned.
--
-- The remediation for the first defect is what made this one easy to reach:
-- the ban control now renders on recovery rows too, so a moderator can ban
-- from that list and watch the row they banned from stay there, offering the
-- only action that undoes the ban. A guard added in one round is new surface
-- for the next.
--
-- The repair is to stop qualifying by status at all. `moderation_source`
-- answers *who put this row in the state it is in*, and after a ban the honest
-- answer for every one of that participant's questions is: a person did. One
-- predicate, one meaning, and nothing left for a later reader to reason about.
-- Both the lock and the update widen together — updating a row this function
-- has not locked is the ordering hazard the comment below exists for.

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
  perform q.id from public.questions q where q.participant_id in (
    select p.id from public.participants p join public.rooms r on r.id=p.room_id
    where r.workspace_id=v_workspace and p.token_hash=v_token
  ) order by q.id for update;
  -- Every question this person asked in this workspace is now hidden, and
  -- hidden by a person. The rows that were already hidden change only their
  -- `moderation_source`, which is the whole point: it takes them out of the
  -- `hidden` + `ai` pair that the recovery list and `set_question_status`'s
  -- one exception are both defined on. the data model says a ban that leaves content on
  -- the projector is a ban in name only, and an Approve button on a banned
  -- person's row is that ban waiting to be undone by the next moderator.
  update public.questions q set status='hidden', pinned=false, moderation_source='person'
    where q.participant_id in (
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
